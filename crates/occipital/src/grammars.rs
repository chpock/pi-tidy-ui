use syntect::parsing::SyntaxSet;

pub(crate) fn load() -> SyntaxSet {
    let bytes = include_bytes!(concat!(env!("OUT_DIR"), "/grammars/grammars.dump"));
    syntect::dumps::from_uncompressed_data(bytes).expect("invalid embedded grammar set")
}
