//! Cross-cutting security primitives. Today this is just the outbound
//! URL guard; future additions (rate-limit helpers, CSRF, content-type
//! sniffing utilities) belong here too.

pub mod secret;
pub mod url;
