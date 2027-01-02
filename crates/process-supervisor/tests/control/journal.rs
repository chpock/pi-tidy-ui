use super::*;

#[test]
fn no_downgrade() {
    scenario_version(2, false, |p| {
        p.commands.write_all(&encode(start("exit"))).unwrap();
        p.receive("START_FAILED");
        let f = p.receive("FINAL");
        assert_eq!(f["complete"], false);
        assert_eq!(f["interventions"]["complete"], true);
        assert_eq!(f["interventions"]["actions"], json!([]));
    });
}

#[test]
fn reject_mixed_dispose() {
    for version in [1, 2] {
        scenario_version(version, false, move |p| {
            p.send(start("exit"));
            p.receive("STARTED");
            p.receive("EXIT");
            p.receive("COLLECTED");
            let mut wrong = frame(2, "DISPOSE", json!({}));
            wrong["v"] = json!(3 - version);
            p.commands.write_all(&encode(wrong)).unwrap();
            let f = p.receive("FINAL");
            assert_eq!(f["cause"], "protocol");
            assert_eq!(f["complete"], false);
        });
    }
}

#[test]
fn natural_exit() {
    scenario_version(2, true, |p| {
        p.send(start("exit"));
        p.receive("STARTED");
        assert_eq!(p.receive("EXIT")["code"], 37);
        p.receive("COLLECTED");
        p.dispose();
        let f = p.receive("FINAL");
        assert_eq!(f["complete"], true);
        assert_eq!(f["treeEmpty"], false);
        let j = &f["interventions"];
        assert_eq!(j["complete"], true);
        assert_eq!(j["omitted"], 0);
        #[cfg(unix)]
        assert_eq!(j["actions"], json!([]));
        #[cfg(windows)]
        {
            let a = &j["actions"][0];
            assert_eq!(j["killOnJobClose"], "armed");
            assert_eq!(a["membership"], "matched");
            assert_eq!(a["scope"], "job");
            assert_eq!(a["phase"], "afterRootExit");
            assert_eq!(a["before"]["active"], 0);
            assert_eq!(a["after"]["active"], 0);
        }
    });
}

#[test]
fn live_root_and_owner_loss() {
    for dispose in [true, false] {
        scenario_version(2, dispose, move |p| {
            p.send(start("hold"));
            p.receive("STARTED");
            if dispose {
                p.dispose()
            } else {
                drop(p.owner.take())
            }
            p.receive("INTERVENTION");
            p.receive("EXIT");
            p.receive("COLLECTED");
            let f = p.receive("FINAL");
            let j = &f["interventions"];
            assert_eq!(j["complete"], true);
            assert_eq!(j["omitted"], 0);
            assert_eq!(j["actions"].as_array().unwrap().len(), 1);
            let a = &j["actions"][0];
            assert_eq!(a["id"], 1);
            assert_eq!(a["target"], 1);
            assert_eq!(a["reason"], if dispose { "dispose" } else { "ownerLost" });
            assert_eq!(a["scope"], if cfg!(windows) { "job" } else { "root" });
            assert_eq!(a["phase"], "beforeRootExit");
            assert_eq!(a["result"], "accepted");
        });
    }
}
