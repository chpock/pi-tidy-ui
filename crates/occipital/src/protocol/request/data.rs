//! DATA wire interpretation. Borrowed plans do not outlive the frame.
use super::{wire, Operation};
use crate::{fault::Fault, limits, protocol::Admission, source::SourceOperation};
use serde::Deserialize;
use serde_json::value::RawValue;

pub mod source;
pub mod style;

use source::SourceRequest;
use style::StyleRequestPlan;

pub(crate) enum DataRequest {
    Source(SourceRequest),
    Styles {
        bytes: Vec<u8>,
        ticket: String,
        admission: Admission,
    },
}
impl DataRequest {
    pub(crate) fn ticket(&self) -> &str {
        match self {
            Self::Source(r) => &r.ticket,
            Self::Styles { ticket, .. } => ticket,
        }
    }
    pub(crate) fn admission(&self) -> Option<Admission> {
        match self {
            Self::Source(r) => r.admission,
            Self::Styles { admission, .. } => Some(*admission),
        }
    }
    pub(crate) fn lease(&self) -> Option<&str> {
        match self {
            Self::Source(SourceRequest {
                operation:
                    SourceOperation::Append { lease, .. } | SourceOperation::Close { lease, .. },
                ..
            }) => Some(lease),
            _ => None,
        }
    }
    pub(crate) fn decode(
        bytes: Vec<u8>,
        instance: &str,
        source_bytes: usize,
        grant: &mut dyn FnMut(usize) -> bool,
    ) -> Result<Self, Fault> {
        if bytes.len() > limits::DATA_WIRE_BYTES {
            return Err(Fault::not_started("frame_limit"));
        }
        if !wire::bounded_depth(&bytes) {
            return Err(wire::invalid());
        }
        let raw: &RawValue = serde_json::from_slice(&bytes).map_err(|_| wire::invalid())?;
        #[derive(Deserialize)]
        struct Kind<'a> {
            #[serde(borrow)]
            op: &'a RawValue,
        }
        let kind: Kind<'_> = wire::decode(raw)?;
        let op: Operation = serde_json::from_str(kind.op.get()).map_err(|_| wire::invalid())?;
        if op == Operation::StylesResolve {
            let plan = StyleRequestPlan::inspect(raw, instance, limits::DATA_BYTES)?;
            let ticket = plan.ticket.into_owned();
            let admission = plan.admission;
            Ok(Self::Styles {
                bytes,
                ticket,
                admission,
            })
        } else {
            let request = source::decode(raw, instance, source_bytes, grant)?;
            drop(bytes);
            Ok(Self::Source(request))
        }
    }
}

/// Reinspect an admitted STYLE frame on its entitled worker turn.
pub(crate) fn inspect_styles<'a>(
    bytes: &'a [u8],
    instance: &str,
) -> Result<StyleRequestPlan<'a>, Fault> {
    let raw: &RawValue = serde_json::from_slice(bytes).map_err(|_| wire::invalid())?;
    StyleRequestPlan::inspect(raw, instance, limits::DATA_BYTES)
}
