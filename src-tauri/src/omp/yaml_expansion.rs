// serde_norway copies an alias's target in place every time the alias is used, and its own guard
// allows a hundred such copies per event, which a 1 MiB file turns into a memory spike. A document
// without aliases never has more nodes than bytes (an empty one counts as one node), so more
// nodes than that proves expansion.
// Counting walks the document without keeping any of it, and stops at the first node over the cap.

use std::cell::Cell;
use std::fmt;

use serde::de::{
    self, DeserializeSeed, Deserializer, EnumAccess, IgnoredAny, MapAccess, SeqAccess,
    VariantAccess, Visitor,
};

/// Fails when `text` expands, through aliases, to more nodes than it has bytes.
pub fn check(text: &str) -> Result<(), String> {
    let seen = Cell::new(0);
    let walk = Walk {
        seen: &seen,
        cap: text.len().max(1),
    };
    walk.deserialize(serde_norway::Deserializer::from_str(text))
        .map_err(|err| err.to_string())
}

#[derive(Clone, Copy)]
struct Walk<'a> {
    seen: &'a Cell<usize>,
    cap: usize,
}

impl Walk<'_> {
    fn count<E: de::Error>(self) -> Result<(), E> {
        let seen = self.seen.get() + 1;
        self.seen.set(seen);
        if seen > self.cap {
            return Err(E::custom(
                "its aliases expand to more than the file's own size",
            ));
        }
        Ok(())
    }
}

macro_rules! leaf {
    ($($visit:ident($ty:ty)),*) => {
        $(fn $visit<E: de::Error>(self, _: $ty) -> Result<(), E> {
            self.count()
        })*
    };
}

impl<'de> DeserializeSeed<'de> for Walk<'_> {
    type Value = ();

    fn deserialize<D: Deserializer<'de>>(self, deserializer: D) -> Result<(), D::Error> {
        deserializer.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for Walk<'_> {
    type Value = ();

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("a YAML node")
    }

    leaf!(
        visit_bool(bool),
        visit_i64(i64),
        visit_u64(u64),
        visit_i128(i128),
        visit_u128(u128),
        visit_f64(f64),
        visit_str(&str)
    );

    fn visit_unit<E: de::Error>(self) -> Result<(), E> {
        self.count()
    }

    fn visit_none<E: de::Error>(self) -> Result<(), E> {
        self.count()
    }

    fn visit_some<D: Deserializer<'de>>(self, inner: D) -> Result<(), D::Error> {
        self.deserialize(inner)
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut items: A) -> Result<(), A::Error> {
        self.count()?;
        while items.next_element_seed(self)?.is_some() {}
        Ok(())
    }

    fn visit_map<A: MapAccess<'de>>(self, mut entries: A) -> Result<(), A::Error> {
        self.count()?;
        while entries.next_key_seed(self)?.is_some() {
            entries.next_value_seed(self)?;
        }
        Ok(())
    }

    fn visit_enum<A: EnumAccess<'de>>(self, tagged: A) -> Result<(), A::Error> {
        self.count()?;
        let (IgnoredAny, content) = tagged.variant()?;
        content.newtype_variant_seed(self)
    }
}
