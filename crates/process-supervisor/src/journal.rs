//! Evidence of this supervisor's own calls, never an inference from a wait status.
//! Only the lifecycle thread writes here. No per-action messages or pipe waits.
use serde::Serialize;
use std::io;

// Fixed vocabulary and integer fields: even 512 bytes per action leave half of
// the 1 MiB frame for the bounded envelope. Reserve before admitting a launch.
const LIMIT: usize = 1024;

#[derive(Serialize)]
struct Action {
    id: usize,
    phase: &'static str,
    scope: &'static str,
    target: usize,
    reason: &'static str,
    method: &'static str,
    result: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<&'static str>,
    #[cfg(windows)]
    before: Option<Counts>,
    #[cfg(windows)]
    after: Option<Counts>,
    #[cfg(windows)]
    membership: &'static str,
}

#[cfg(windows)]
#[derive(Serialize, Clone, Copy)]
pub struct Counts {
    pub active: u32,
    pub total: u32,
}

#[derive(Default, Serialize)]
pub struct Journal {
    complete: bool,
    omitted: u64,
    actions: Vec<Action>,
    #[cfg(windows)]
    #[serde(rename = "killOnJobClose", skip_serializing_if = "Option::is_none")]
    policy: Option<&'static str>,
    #[serde(skip)]
    reason: Option<&'static str>,
    #[cfg(target_os = "linux")]
    #[serde(skip)]
    members: std::collections::HashMap<i32, usize>,
}

impl Journal {
    pub fn enabled() -> io::Result<Self> {
        let mut j = Self::default();
        j.actions
            .try_reserve_exact(LIMIT)
            .map_err(io::Error::other)?;
        #[cfg(target_os = "linux")]
        j.members.try_reserve(LIMIT).map_err(io::Error::other)?;
        j.complete = true;
        Ok(j)
    }
    pub fn closing(&mut self, cause: Option<&'static str>) {
        // A later channel failure must not relabel an earlier rescue attempt.
        self.reason.get_or_insert(cause.unwrap_or("rescue"));
    }
    pub fn incomplete(&mut self) {
        self.complete = false;
    }

    fn begin(
        &mut self,
        after_exit: bool,
        scope: &'static str,
        target: usize,
        method: &'static str,
    ) -> Option<&mut Action> {
        if self.actions.capacity() == 0 {
            return None;
        }
        if self.actions.len() == LIMIT {
            self.incomplete();
            self.omitted = self.omitted.saturating_add(1);
            return None;
        }
        self.actions.push(Action {
            id: self.actions.len() + 1,
            phase: if after_exit {
                "afterRootExit"
            } else {
                "beforeRootExit"
            },
            scope,
            target,
            method,
            reason: self.reason.unwrap_or("rescue"),
            result: "unknown",
            error: None,
            #[cfg(windows)]
            before: None,
            #[cfg(windows)]
            after: None,
            #[cfg(windows)]
            membership: "unknown",
        });
        self.actions.last_mut()
    }

    #[cfg(target_os = "linux")]
    pub fn collected(&mut self, pid: i32) {
        // Only the sole reaper may retire this mapping. A later PID reuse
        // receives a different target even during the same reclamation pass.
        self.members.remove(&pid);
    }

    #[cfg(unix)]
    pub fn kill(
        &mut self,
        member: Option<i32>,
        after_exit: bool,
        call: impl FnOnce() -> io::Result<()>,
    ) -> io::Result<()> {
        let target = 1;
        #[cfg(target_os = "linux")]
        let target = if let Some(pid) = member
            && self.actions.capacity() != 0
            && self.actions.len() < LIMIT
        {
            *self.members.entry(pid).or_insert(self.actions.len() + 2)
        } else {
            target
        };
        let action = self.begin(
            after_exit,
            if member.is_some() { "member" } else { "root" },
            target,
            "SIGKILL",
        );
        let result = call();
        if let Some(a) = action {
            a.record(&result);
        }
        result
    }

    #[cfg(windows)]
    pub fn job_armed(&mut self) {
        // Job drop can act even on an early return with no explicit call.
        // Until confirmed empty, its effect is unknown.
        self.policy = Some("armed");
        self.incomplete();
    }
    #[cfg(windows)]
    pub fn terminate_job(
        &mut self,
        after_exit: bool,
        before: Option<Counts>,
        captured: Option<usize>,
        call: impl FnOnce() -> io::Result<()>,
    ) -> io::Result<()> {
        let action = self.begin(after_exit, "job", 1, "TerminateJobObject");
        if let Some(a) = action {
            a.before = before;
            a.membership = match (before, captured) {
                (Some(c), Some(n)) if c.active as usize == n => "matched",
                (Some(_), Some(_)) => "mismatch",
                _ => "unknown",
            };
            let result = call();
            a.record(&result);
            result
        } else {
            call()
        }
    }
    #[cfg(windows)]
    pub fn observed_job(&mut self, counts: Counts) {
        if self.omitted == 0
            && let Some(a) = self.actions.last_mut()
        {
            a.after = Some(counts);
            if let Some(before) = a.before {
                if before.total != counts.total {
                    a.membership = "drift";
                }
                if a.membership == "matched" && counts.active == 0 && self.policy.is_some() {
                    self.complete = true;
                }
            }
        }
    }
}
impl Action {
    fn record(&mut self, result: &io::Result<()>) {
        self.result = match result {
            Ok(()) => "accepted",
            #[cfg(unix)]
            Err(e) if e.raw_os_error() == Some(libc::ESRCH) => "targetAbsent",
            Err(e) => {
                self.error = Some(match e.kind() {
                    io::ErrorKind::PermissionDenied => "permissionDenied",
                    io::ErrorKind::InvalidInput => "invalidInput",
                    _ => "other",
                });
                "failed"
            }
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn uncertain_job_never_proves_nonintervention() {
        for (captured, expected) in [(None, "unknown"), (Some(0), "mismatch"), (Some(1), "drift")] {
            let mut j = Journal::enabled().unwrap();
            j.job_armed();
            assert!(!j.complete);
            let before = Counts {
                active: 1,
                total: 2,
            };
            j.terminate_job(true, Some(before), captured, || Ok(()))
                .unwrap();
            if captured == Some(1) {
                j.observed_job(Counts {
                    active: 0,
                    total: 3,
                });
            }
            assert_eq!(j.actions[0].before.unwrap().active, 1);
            assert_eq!(j.actions[0].membership, expected);
            assert_eq!(j.actions[0].result, "accepted");
            assert!(!j.complete);
        }
    }

    #[cfg(unix)]
    #[test]
    fn failed_attempt_is_still_evidence() {
        let mut j = Journal::enabled().unwrap();
        j.closing(Some("ownerLost"));
        j.closing(Some("receiptLost"));
        j.kill(None, false, || Err(io::ErrorKind::PermissionDenied.into()))
            .unwrap_err();
        assert!(j.complete);
        assert_eq!(j.actions[0].reason, "ownerLost");
        assert_eq!(j.actions[0].error, Some("permissionDenied"));
    }

    #[test]
    fn overflow_preserves_prefix_and_never_skips_rescue() {
        let mut j = Journal::enabled().unwrap();
        let mut calls = 0;
        for _ in 0..LIMIT + 3 {
            let mut call = || {
                calls += 1;
                Err(io::ErrorKind::PermissionDenied.into())
            };
            #[cfg(unix)]
            let result = j.kill(None, true, &mut call);
            #[cfg(windows)]
            let result = j.terminate_job(
                true,
                Some(Counts {
                    active: u32::MAX,
                    total: u32::MAX,
                }),
                None,
                &mut call,
            );
            assert_eq!(result.unwrap_err().kind(), io::ErrorKind::PermissionDenied);
        }
        assert_eq!(calls, LIMIT + 3);
        assert!(!j.complete);
        assert_eq!(j.omitted, 3);
        assert_eq!(j.actions.len(), LIMIT);
        assert_eq!(j.actions[0].id, 1);
        assert_eq!(j.actions[LIMIT - 1].id, LIMIT);
        assert_eq!(j.actions[0].result, "failed");
        assert!(serde_json::to_vec(&j).unwrap().len() < 524288);
    }
    #[cfg(target_os = "linux")]
    #[test]
    fn absent_target_and_recycled_pid() {
        let mut j = Journal::enabled().unwrap();
        j.kill(Some(42), false, || Ok(())).unwrap();
        j.kill(Some(42), true, || {
            Err(io::Error::from_raw_os_error(libc::ESRCH))
        })
        .unwrap_err();
        assert_eq!(j.actions[1].result, "targetAbsent");
        assert_eq!(j.actions[0].target, j.actions[1].target);
        j.collected(42);
        j.kill(Some(42), true, || Ok(())).unwrap();
        assert_ne!(j.actions[0].target, j.actions[2].target);
    }
}
