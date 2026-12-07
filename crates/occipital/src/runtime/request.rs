//! Fund DATA decoding with the original request credit.
use crate::{credit::Credit, fault::Fault, protocol::request::data::DataRequest};

pub(super) fn decode(
    bytes: Vec<u8>,
    instance: &str,
    source_bytes: usize,
    credit: &mut Credit,
) -> Result<DataRequest, Fault> {
    let base = credit.bytes();
    let mut owned = 0;
    let request = DataRequest::decode(bytes, instance, source_bytes, &mut |n| {
        let Some(total) = base.checked_add(n) else {
            return false;
        };
        if credit.resize(total).is_err() {
            return false;
        }
        owned = n;
        true
    })?;
    if matches!(&request, DataRequest::Source(_)) {
        credit.resize(
            owned
                .checked_add(4096)
                .ok_or(Fault::not_started("data_limit"))?,
        )?;
    }
    Ok(request)
}
