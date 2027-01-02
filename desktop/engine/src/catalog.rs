use std::collections::HashMap;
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

// Steam's menu also offers regions without servers of their own. Steam may already use one of
// them, so the app needs their names, but there is nothing in them to test.
static MENU: LazyLock<HashMap<u32, String>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../shared/steam-menu.json"))
        .expect("shared/steam-menu.json maps cells to names")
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
    region_name(cell)
        .or_else(|| MENU.get(&cell).map(String::as_str))
        .map_or_else(|| format!("Unlisted region {cell}"), str::to_owned)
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

    #[test]
    fn names_regions_that_steam_offers_but_has_no_servers_in() {
        assert_eq!(region_label(2), "US - New York");
        assert_eq!(region_label(49), "US - Denver");
        assert_eq!(region_name(49), None);
        assert!(MENU.keys().all(|&cell| region_name(cell).is_none()));
    }
}
