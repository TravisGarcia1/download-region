use std::sync::LazyLock;

use serde::Deserialize;

#[derive(Debug, Deserialize)]
pub struct Region {
    pub cell: u32,
    pub name: String,
}

#[derive(Debug, Deserialize)]
pub struct Chunk {
    pub path: String,
    pub bytes: u64,
}

#[derive(Debug, Deserialize)]
pub struct Catalog {
    pub regions: Vec<Region>,
    pub chunks: Vec<Chunk>,
}

static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../shared/steam.json"))
        .expect("shared/steam.json matches Catalog")
});

pub fn catalog() -> &'static Catalog {
    &CATALOG
}

pub fn region_name(cell: u32) -> Option<&'static str> {
    catalog()
        .regions
        .iter()
        .find(|r| r.cell == cell)
        .map(|r| r.name.as_str())
}

pub fn region_label(cell: u32) -> String {
    region_name(cell).map_or_else(|| format!("Unlisted region {cell}"), str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_list_is_usable() {
        let catalog = catalog();
        assert!(!catalog.regions.is_empty());
        assert!(!catalog.chunks.is_empty());
        let mut cells: Vec<u32> = catalog.regions.iter().map(|r| r.cell).collect();
        cells.sort_unstable();
        cells.dedup();
        assert_eq!(cells.len(), catalog.regions.len());
        assert!(
            catalog
                .chunks
                .iter()
                .all(|c| c.bytes > 0 && c.path.starts_with("/depot/"))
        );
        assert_eq!(region_name(1), Some("US - Chicago"));
        assert_eq!(region_label(1), "US - Chicago");
        assert_eq!(region_label(9999), "Unlisted region 9999");
    }
}
