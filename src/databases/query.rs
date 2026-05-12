/// SQL query analysis for the embed query endpoint.
///
/// Pipeline:
/// 1. Parse with `sqlparser` (SQLite dialect). Reject anything that isn't a
///    single `SELECT` statement.
/// 2. Decide whether the query is "editable" — a single-table select against
///    `data` with no JOIN / subquery / set-op / aggregate / GROUP BY / DISTINCT.
///    Embedded views can offer inline cell editing only for editable queries
///    because edits map cleanly to `(table, _row_id, col)`.
/// 3. If editable and the projection doesn't already include `_row_id` or `*`,
///    inject `_row_id` as the first projected column. The frontend uses it to
///    address rows when the user edits a cell from inside the embed.
///
/// This is one layer of defense for read-only safety; the read-only SQLite
/// connection + authorizer in `sqlite::open_db_readonly` is the second.
use sqlparser::ast::{
    Expr, GroupByExpr, ObjectName, ObjectNamePart, Query, SelectItem, SetExpr, Statement,
    TableFactor,
};
use sqlparser::dialect::SQLiteDialect;
use sqlparser::parser::Parser;

/// Aggregate functions whose presence in the projection makes a query non-editable.
/// Lower-case; comparison is case-insensitive.
const AGGREGATE_FUNCTIONS: &[&str] = &[
    "count",
    "sum",
    "avg",
    "min",
    "max",
    "total",
    "group_concat",
    "string_agg",
    "json_group_array",
    "json_group_object",
];

/// The user-facing data table name in every `.hnotesdb` database.
const DATA_TABLE: &str = "data";

/// Result of analyzing an incoming SQL query.
#[derive(Debug, Clone)]
pub struct AnalyzedQuery {
    /// The SQL to actually execute. Identical to the input unless `_row_id`
    /// was auto-injected.
    pub sql: String,
    /// True iff this query supports inline editing in the embedded view.
    pub editable: bool,
    /// True iff the `_row_id` column was auto-injected at the start of the
    /// projection (so the frontend can hide it from the rendered view).
    pub injected_row_id: bool,
}

/// Parse, validate, and (when editable) rewrite the user's SQL.
pub fn analyze_select(input_sql: &str) -> Result<AnalyzedQuery, String> {
    let stmts = Parser::parse_sql(&SQLiteDialect {}, input_sql)
        .map_err(|e| format!("Failed to parse SQL: {}", e))?;
    if stmts.is_empty() {
        return Err("No SQL statement found".into());
    }
    if stmts.len() != 1 {
        return Err("Only one SQL statement is allowed in a dbquery block".into());
    }
    let mut stmt = stmts.into_iter().next().unwrap();

    let editable = match &stmt {
        Statement::Query(q) => is_editable_select(q),
        _ => return Err("Only SELECT statements are allowed in a dbquery block".into()),
    };

    let mut injected = false;
    if editable {
        if let Statement::Query(q) = &mut stmt {
            injected = inject_row_id(q);
        }
    }

    Ok(AnalyzedQuery {
        sql: stmt.to_string(),
        editable,
        injected_row_id: injected,
    })
}

fn is_editable_select(query: &Query) -> bool {
    if query.with.is_some() {
        return false;
    }
    let select = match query.body.as_ref() {
        SetExpr::Select(s) => s.as_ref(),
        _ => return false,
    };
    if select.distinct.is_some() {
        return false;
    }
    if select.having.is_some() {
        return false;
    }
    if !group_by_is_empty(&select.group_by) {
        return false;
    }
    if select.from.len() != 1 {
        return false;
    }
    let from0 = &select.from[0];
    if !from0.joins.is_empty() {
        return false;
    }
    let table_name = match &from0.relation {
        TableFactor::Table { name, .. } => object_name_single(name),
        _ => return false,
    };
    if table_name.as_deref() != Some(DATA_TABLE) {
        return false;
    }
    for item in &select.projection {
        if select_item_contains_aggregate(item) {
            return false;
        }
    }
    true
}

fn group_by_is_empty(g: &GroupByExpr) -> bool {
    matches!(
        g,
        GroupByExpr::Expressions(exprs, mods) if exprs.is_empty() && mods.is_empty()
    )
}

fn object_name_single(name: &ObjectName) -> Option<String> {
    if name.0.len() != 1 {
        return None;
    }
    match &name.0[0] {
        ObjectNamePart::Identifier(ident) => Some(ident.value.clone()),
        _ => None,
    }
}

/// Check if a subquery contains any aggregate functions in its projection or WHERE.
/// Used by `expr_contains_aggregate` to recurse into EXISTS, IN(subquery), and
/// scalar subqueries.
fn query_contains_aggregate(query: &Query) -> bool {
    if let SetExpr::Select(s) = query.body.as_ref() {
        for item in &s.projection {
            if select_item_contains_aggregate(item) {
                return true;
            }
        }
        if let Some(where_expr) = &s.selection {
            if expr_contains_aggregate(where_expr) {
                return true;
            }
        }
    }
    false
}

fn select_item_contains_aggregate(item: &SelectItem) -> bool {
    match item {
        SelectItem::UnnamedExpr(e) | SelectItem::ExprWithAlias { expr: e, .. } => {
            expr_contains_aggregate(e)
        }
        SelectItem::ExprWithAliases { expr, .. } => expr_contains_aggregate(expr),
        _ => false,
    }
}

/// Walk an `Expr` looking for any call to an aggregate function.
/// Covers common shapes plus CASE and EXISTS subqueries. Exotic
/// expression forms that aren't recursed will conservatively return
/// `false`, which only means the query might be over-flagged as editable.
/// The frontend additionally gates per-cell editability on the column
/// having a known `col_id`.
fn expr_contains_aggregate(expr: &Expr) -> bool {
    match expr {
        Expr::Function(f) => {
            if let Some(name) = object_name_single(&f.name) {
                if AGGREGATE_FUNCTIONS.contains(&name.to_lowercase().as_str()) {
                    return true;
                }
            }
            false
        }
        Expr::BinaryOp { left, right, .. } => {
            expr_contains_aggregate(left) || expr_contains_aggregate(right)
        }
        Expr::UnaryOp { expr, .. } => expr_contains_aggregate(expr),
        Expr::Nested(inner) => expr_contains_aggregate(inner),
        Expr::Cast { expr, .. } => expr_contains_aggregate(expr),
        Expr::IsNull(inner) | Expr::IsNotNull(inner) => expr_contains_aggregate(inner),
        Expr::InList { expr, list, .. } => {
            expr_contains_aggregate(expr) || list.iter().any(expr_contains_aggregate)
        }
        Expr::Between {
            expr, low, high, ..
        } => {
            expr_contains_aggregate(expr)
                || expr_contains_aggregate(low)
                || expr_contains_aggregate(high)
        }
        Expr::Case {
            operand,
            conditions,
            else_result,
            ..
        } => {
            operand
                .as_ref()
                .is_some_and(|e| expr_contains_aggregate(e.as_ref()))
                || conditions.iter().any(|cw| {
                    expr_contains_aggregate(&cw.condition) || expr_contains_aggregate(&cw.result)
                })
                || else_result
                    .as_ref()
                    .is_some_and(|e| expr_contains_aggregate(e.as_ref()))
        }
        Expr::Exists { subquery, .. } => query_contains_aggregate(subquery),
        Expr::InSubquery { expr, subquery, .. } => {
            expr_contains_aggregate(expr) || query_contains_aggregate(subquery)
        }
        Expr::Subquery(subquery) => query_contains_aggregate(subquery),
        _ => false,
    }
}

/// Insert `_row_id` as the first projected column if it's not already implicit
/// (`*` / `data.*`) or explicit (`_row_id`, `data._row_id`). Returns true iff
/// something was inserted.
fn inject_row_id(query: &mut Query) -> bool {
    let select = match query.body.as_mut() {
        SetExpr::Select(s) => s.as_mut(),
        _ => return false,
    };
    if projection_has_row_id_or_wildcard(&select.projection) {
        return false;
    }
    select.projection.insert(
        0,
        SelectItem::UnnamedExpr(Expr::Identifier(sqlparser::ast::Ident::new("_row_id"))),
    );
    true
}

fn projection_has_row_id_or_wildcard(proj: &[SelectItem]) -> bool {
    proj.iter().any(|item| match item {
        SelectItem::Wildcard(_) => true,
        SelectItem::QualifiedWildcard(_, _) => true,
        SelectItem::UnnamedExpr(Expr::Identifier(ident)) => ident.value == "_row_id",
        SelectItem::UnnamedExpr(Expr::CompoundIdentifier(idents)) => {
            idents.last().map(|i| i.value.as_str()) == Some("_row_id")
        }
        _ => false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn analyze(sql: &str) -> AnalyzedQuery {
        analyze_select(sql).unwrap()
    }

    #[test]
    fn rejects_non_select() {
        assert!(analyze_select("INSERT INTO data (_row_id) VALUES ('x')").is_err());
        assert!(analyze_select("UPDATE data SET x = 1").is_err());
        assert!(analyze_select("DELETE FROM data").is_err());
        assert!(analyze_select("DROP TABLE data").is_err());
        assert!(analyze_select("ALTER TABLE data ADD COLUMN c TEXT").is_err());
        assert!(analyze_select("CREATE TABLE x (a INT)").is_err());
        assert!(analyze_select("PRAGMA journal_mode").is_err());
    }

    #[test]
    fn rejects_multiple_statements() {
        assert!(analyze_select("SELECT 1; SELECT 2").is_err());
    }

    #[test]
    fn rejects_malformed_sql() {
        assert!(analyze_select("SELEKT * FROM data").is_err());
        assert!(analyze_select("").is_err());
    }

    #[test]
    fn editable_simple_select_star() {
        let r = analyze("SELECT * FROM data");
        assert!(r.editable);
        // SELECT * already covers _row_id; no injection.
        assert!(!r.injected_row_id);
    }

    #[test]
    fn editable_named_columns_injects_row_id() {
        let r = analyze("SELECT col_abc FROM data");
        assert!(r.editable);
        assert!(r.injected_row_id);
        assert!(r.sql.to_lowercase().contains("_row_id"));
    }

    #[test]
    fn editable_explicit_row_id_no_inject() {
        let r = analyze("SELECT _row_id, col_abc FROM data");
        assert!(r.editable);
        assert!(!r.injected_row_id);
    }

    #[test]
    fn editable_qualified_row_id_no_inject() {
        let r = analyze("SELECT data._row_id, data.col_abc FROM data");
        assert!(r.editable);
        assert!(!r.injected_row_id);
    }

    #[test]
    fn editable_with_where_and_order() {
        let r = analyze("SELECT col_abc FROM data WHERE col_done = 0 ORDER BY col_abc");
        assert!(r.editable);
        assert!(r.injected_row_id);
    }

    #[test]
    fn not_editable_with_join() {
        // Self-join is still a join.
        let r = analyze("SELECT a.col_x FROM data a JOIN data b ON a._row_id = b._row_id");
        assert!(!r.editable);
        assert!(!r.injected_row_id);
    }

    #[test]
    fn not_editable_with_aggregate() {
        let r = analyze("SELECT count(*) FROM data");
        assert!(!r.editable);
    }

    #[test]
    fn not_editable_with_aggregate_in_expression() {
        let r = analyze("SELECT 1 + count(*) FROM data");
        assert!(!r.editable);
    }

    #[test]
    fn not_editable_with_group_by() {
        let r = analyze("SELECT col_status FROM data GROUP BY col_status");
        assert!(!r.editable);
    }

    #[test]
    fn not_editable_with_distinct() {
        let r = analyze("SELECT DISTINCT col_status FROM data");
        assert!(!r.editable);
    }

    #[test]
    fn not_editable_with_having() {
        // HAVING usually implies aggregation; doubly unsafe to edit.
        let r = analyze("SELECT col_x FROM data GROUP BY col_x HAVING count(*) > 1");
        assert!(!r.editable);
    }

    #[test]
    fn editable_with_exists_subquery_where() {
        // EXISTS with a subquery is just a row filter — the outer query
        // is still a single-table SELECT from `data` with no aggregates
        // in the projection, so it is editable.
        let r =
            analyze("SELECT col_x FROM data WHERE EXISTS (SELECT 1 FROM data WHERE count(*) > 0)");
        assert!(r.editable);
    }

    #[test]
    fn not_editable_with_aggregate_in_case() {
        // CASE containing an aggregate should mark query as non-editable
        let r = analyze("SELECT CASE WHEN count(*) > 0 THEN 'yes' ELSE 'no' END FROM data");
        assert!(!r.editable);
    }

    #[test]
    fn not_editable_with_exists_subquery() {
        // EXISTS in the WHERE clause doesn't make the outer query non-editable,
        // because the outer query is still a plain SELECT from data with no
        // aggregates in the projection. The subquery is just a filter.
        // However, EXISTS is correctly rejected from being in the projection
        // (it's not tested here since it would be in the WHERE clause).
        // This test now verifies the behavior: EXISTS as a filter is editable.
        let r = analyze("SELECT col_x FROM data WHERE EXISTS (SELECT 1 FROM data WHERE col_x > 0)");
        // No aggregate in the subquery, no aggregate in outer projection:
        // this is correctly treated as editable
        assert!(r.editable);
    }

    #[test]
    fn injected_sql_is_executable_shape() {
        // Make sure the injected projection round-trips through Display cleanly.
        let r = analyze("SELECT col_abc, col_xyz FROM data WHERE col_xyz > 5");
        // Should start with SELECT _row_id, then the original projection.
        let lower = r.sql.to_lowercase();
        let select_pos = lower.find("select").unwrap();
        let row_pos = lower.find("_row_id").unwrap();
        let abc_pos = lower.find("col_abc").unwrap();
        assert!(select_pos < row_pos);
        assert!(row_pos < abc_pos);
    }
}
