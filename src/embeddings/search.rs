//! §51 — flat cosine-similarity scan over stored chunk vectors.
//!
//! No ANN index in v1 (the spec defers HNSW until ~100k chunks). A dense f32
//! dot product over a few thousand chunks is well under 10ms, so a linear scan
//! keeps the storage layer trivial and exact.

/// Pack an f32 vector into a little-endian byte BLOB for SQLite storage.
pub fn pack_f32(v: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(v.len() * 4);
    for x in v {
        out.extend_from_slice(&x.to_le_bytes());
    }
    out
}

/// Unpack a little-endian byte BLOB back into an f32 vector. Trailing bytes
/// that don't form a full f32 are ignored (defensive against corruption).
pub fn unpack_f32(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect()
}

/// Element-wise mean of equal-length vectors — the centroid. Used to represent
/// a whole note (its chunk vectors) as one query vector for related-notes.
/// Returns an empty vector when given no input.
pub fn centroid(vectors: &[Vec<f32>]) -> Vec<f32> {
    let dim = match vectors.first() {
        Some(v) => v.len(),
        None => return Vec::new(),
    };
    let mut sum = vec![0.0f32; dim];
    let mut count = 0usize;
    for v in vectors {
        if v.len() != dim {
            continue;
        }
        for (i, x) in v.iter().enumerate() {
            sum[i] += x;
        }
        count += 1;
    }
    if count == 0 {
        return Vec::new();
    }
    for s in &mut sum {
        *s /= count as f32;
    }
    sum
}

/// Cosine similarity of two equal-length vectors. Returns 0.0 for length
/// mismatch or a zero-magnitude vector (no meaningful direction).
pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let mut dot = 0.0f32;
    let mut na = 0.0f32;
    let mut nb = 0.0f32;
    for i in 0..a.len() {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    if na == 0.0 || nb == 0.0 {
        return 0.0;
    }
    dot / (na.sqrt() * nb.sqrt())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pack_unpack_round_trip() {
        let v = vec![0.0f32, 1.5, -2.25, 3.125];
        assert_eq!(unpack_f32(&pack_f32(&v)), v);
    }

    #[test]
    fn cosine_identical_is_one() {
        let v = vec![1.0, 2.0, 3.0];
        assert!((cosine(&v, &v) - 1.0).abs() < 1e-6);
    }

    #[test]
    fn cosine_orthogonal_is_zero() {
        assert!(cosine(&[1.0, 0.0], &[0.0, 1.0]).abs() < 1e-6);
    }

    #[test]
    fn centroid_averages_and_handles_empty() {
        assert_eq!(centroid(&[]), Vec::<f32>::new());
        let c = centroid(&[vec![0.0, 2.0], vec![4.0, 0.0]]);
        assert_eq!(c, vec![2.0, 1.0]);
    }

    #[test]
    fn cosine_handles_mismatch_and_zero() {
        assert_eq!(cosine(&[1.0, 2.0], &[1.0]), 0.0);
        assert_eq!(cosine(&[0.0, 0.0], &[1.0, 1.0]), 0.0);
    }

}
