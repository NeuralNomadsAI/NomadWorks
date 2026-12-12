"""Run after `npm run build`; requires Python 3 and opencode 2.3.2 on PATH.

Exercises native runner/specialist blocking with a private service and deterministic loopback
model. No provider credentials or changes to an existing project are needed.
"""
import argparse
import base64
import http.server
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request


ROOT = Path(__file__).resolve().parents[1]
qa_ready = threading.Event()
approval = threading.Event()
timing_release = threading.Event()
timing_started = threading.Event()
attempts = {}
lock = threading.Lock()


class Model(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        msgs = body["messages"]
        if os.getenv("NOMADWORKS_SMOKE_DEBUG"):
            print([str(m.get("content"))[:800] for m in msgs if m["role"] == "tool"][-2:], flush=True)
        system = " ".join(str(m["content"]) for m in msgs if m["role"] in ("system", "developer"))
        role = next((r for r in ("pma", "runner", "lead", "ba", "dev", "qa", "host") if f"SMOKE_ROLE_{r}" in system), "aux")
        with lock:
            attempts[role] = n = attempts.get(role, 0) + 1
        names = [t["function"]["name"] for t in body.get("tools", [])]
        if role == "runner":
            assert any(name.endswith("subagent") for name in names), names
            assert not any(name.endswith("nomadworks_run_specialist") for name in names), names
        calls = []
        if self.server.catalog:
            # Capture the actual request, not the plugin's pre-snapshot registry.
            actor = next((a for a in ("build", "developer", "product_manager") if
                          any(m["role"] == "user" and f"CATALOG:{a}!" in str(m["content"]) for m in msgs)), None)
            if actor and "execute" in names:
                self.server.direct[actor] = {n for n in names if n.startswith("nomadworks_")}
                update = next(t["function"] for t in body["tools"] if t["function"]["name"] == "nomadworks_work_update")
                variants = update["parameters"]["properties"]["operations"]["items"]["anyOf"]
                self.server.actions[actor] = {v["properties"]["action"]["enum"][0] for v in variants}
                if not any(m["role"] == "tool" for m in msgs):
                    calls = [("execute", {"code": 'return search({query:"nomadworks",limit:100}).items.map(x=>x.path).filter(p=>p.startsWith("tools.nomadworks_"))'})]
                elif actor == "product_manager":
                    count = sum(m["role"] == "tool" for m in msgs)
                    if count == 1:
                        calls = [("nomadworks_work_create", {"kind": "task", "title": "Check export",
                                  "complexity": "tiny", "track": "investigation", "slice": "logic"})]
                    elif count == 2:
                        calls = [("nomadworks_work_update", {"id": "TASK-001", "operations": [
                            {"action": "update_brief", "objective": "Reproduce export failure"},
                            {"action": "assign", "assigned_to": "tech_lead"},
                            {"action": "transition", "to": "blocked", "reason": "Need reproduction input"}
                        ]})]
                    elif count == 3:
                        calls = [("nomadworks_work_get", {"id": "TASK-001", "parts": ["objective", "history"]})]
        elif self.server.roundtable:
            table_id = "ROUNDTABLE-001"
            if role == "pma" and n == 1:
                calls = [("nomadworks_roundtable", {"action": "start", "topic": "Review the export label.", "participants": ["tech_lead", "qa_engineer"]})]
            if role == "pma" and msgs[-1].get("content") == "RESUME_TABLE":
                calls = [("nomadworks_roundtable", {"action": "resume", "resume_id": table_id})]
            if role == "host":
                latest_prompt = max(i for i, msg in enumerate(msgs) if msg["role"] == "user" and "Host ROUNDTABLE-" in str(msg["content"]))
                results = [str(m["content"]) for m in msgs[latest_prompt:] if m["role"] == "tool"]
                if not results:
                    calls = [("nomadworks_roundtable_host", {"id": table_id})]
                elif results[-1].startswith("Summarize "):
                    assert all("Reviewed by " + speaker in results[-1] for speaker in ("qa_engineer", "tech_lead"))
                    calls = [("nomadworks_roundtable_host", {"id": table_id, "summary": "# Export label\n\nBoth specialists reviewed the export label. Neither added a concern in round two."})]
        elif role == "pma" and n == 1:
            args = {"kind": "task", "title": "Review demo", "complexity": "complex", "track": "technical", "slice": "qa"}
            calls = [("nomadworks_work_create", args)]
        elif role == "pma" and n == 2:
            calls = [("subagent", {"agent":"workflow_runner", "description":"Review demo", "prompt":"Task ID: TASK-001\nGet QA and Tech Lead reviews."})]
        elif role == "runner" and n == 1:
            calls = [("subagent", {"agent": agent, "description": "Review demo", "prompt": "Review TASK-001."})
                     for agent in ("qa_engineer", "tech_lead")]
        elif role == "pma" and "ROOT_TIMING_CHECK" in str(msgs) and not timing_started.is_set():
            timing_started.set()
            calls = [("subagent", {"agent": agent, "description": "Timing check", "prompt": "TIMING_LEAF: Review TASK-001."})
                     for agent in ("developer", "qa_engineer")]
        if calls:
            delta = {"tool_calls": [{"index": i, "id": f"call_{role}_{n}_{i}", "type": "function",
                                    "function": {"name": next(t for t in names if t.endswith(name)), "arguments": json.dumps(args)}}
                                    for i, (name, args) in enumerate(calls)]}
        else:
            if role in ("dev", "qa") and "TIMING_LEAF" in str(msgs):
                timing_release.wait(50)
            if role == "qa" and (not self.server.roundtable or ((self.server.interrupt_qa or self.server.interrupt_host) and n == 2)):
                qa_ready.wait(50)
            if role == "lead" and not self.server.roundtable:
                approval.wait(50)
            recommendation = "QA cancelled; Tech Lead approved." if self.server.interrupt_qa else "Final recommendation: accept SCR-005."
            replies = {"lead": "LATE_TECH_LEAD_APPROVAL", "qa": "QA_VERIFIED", "pma": "PMA available",
                       "runner": (recommendation if all(
                           any(m["role"] == "tool" and expected in str(m["content"]) for m in msgs)
                           for expected in ("cancelled:" if self.server.interrupt_qa else "QA_VERIFIED", "LATE_TECH_LEAD_APPROVAL"))
                                  else "QA passed; waiting for Tech Lead." if "QA_VERIFIED" in str(msgs)
                                  else "Progress: waiting for specialists.")}
            delta = {"content": replies.get(role, "Round finished.")}
            if self.server.roundtable and role in ("lead", "qa"):
                speaker = "tech_lead" if role == "lead" else "qa_engineer"
                reply = f"Reviewed by {speaker}." if n == 1 else "nomadworks_roundtable_nothing_further_to_add"
                delta = {"content": f"[Agent Message] From: {speaker} To: roundtable_host\n{reply}"}
            if self.server.roundtable and role == "host":
                delta = {"content": results[-1]}
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for part, finish in [({"role": "assistant", **delta}, None), ({}, "tool_calls" if "tool_calls" in delta else "stop")]:
            chunk = {"id": f"fixture-{role}-{n}", "created": 1, "object": "chat.completion.chunk", "model": "tester",
                     "choices": [{"index": 0, "delta": part, "finish_reason": finish}]}
            try:
                self.wfile.write(("data: " + json.dumps(chunk) + "\n\n").encode())
            except (BrokenPipeError, ConnectionResetError):
                if self.server.interrupt_qa or self.server.interrupt_host:
                    return
                raise
        self.wfile.write(b"data: [DONE]\n\n")


def eventually(fn, description):
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        try:
            if value := fn():
                return value
        except ConnectionError:
            pass
        except urllib.error.URLError as err:
            if isinstance(err, urllib.error.HTTPError) and not (description == "service startup" and err.code == 503):
                raise
        time.sleep(0.1)
    raise AssertionError(f"Timed out waiting for {description}; model calls: {attempts}")


def check_catalog(project, api, model):
    common = {"work_list", "work_get", "work_update"}
    model.actions = {}
    extra = {"build": set(), "developer": {"add_report"},
             "product_manager": {"update_brief", "update_routing", "set_criteria", "set_execution_plan",
                                 "assign", "transition", "record_decision", "transition_scr"}}
    expected = {
        "build": common,
        "developer": common | {"validate"},
        "product_manager": common | {"init", "validate", "roundtable", "start_discussion", "stop_discussion",
                                     "work_create"}
    }
    for agent, suffixes in expected.items():
        sid = api("session", {"agent": agent, "location": {"directory": str(project)}})["data"]["id"]
        if agent == "product_manager":
            pma = sid
        api(f"session/{sid}/prompt", {"text": f"CATALOG:{agent}! List the available NomadWorks tools."})
        def result():
            return next((p["state"] for m in api(f"session/{sid}/message?type=assistant")["data"]
                         for p in m["content"] if p["type"] == "tool" and p["name"] == "execute"
                         and p["state"]["status"] in ("completed", "error")), None)
        state = eventually(result, f"{agent} Code Mode search")
        assert state["status"] == "completed", state
        paths = json.loads(next(part["text"] for part in state["content"] if part["type"] == "text"))
        assert paths == [], (agent, "Unexpected NomadWorks tools in Code Mode", paths)
        visible = model.direct[agent]
        assert model.actions[agent] == extra[agent] | {"add_note", "add_reference"}, (agent, model.actions)
        assert visible == {"nomadworks_" + s for s in suffixes}, (agent, sorted(visible), sorted(suffixes))
        print(f"PASS: {agent} sees {len(visible)} direct NomadWorks tools and none in Code Mode.")
    def work_results():
        states = {p["name"]: p["state"] for m in api(f"session/{pma}/message?type=assistant")["data"]
                  for p in m["content"] if p["type"] == "tool" and p["name"].startswith("nomadworks_work_")}
        for state in states.values():
            assert state["status"] != "error", state
        if states.get("nomadworks_work_get", {}).get("status") == "completed":
            return {name: json.loads(next(part["text"] for part in state["content"] if part["type"] == "text"))
                    for name, state in states.items()}
    results = eventually(work_results, "PMA mixed update and combined read")
    receipt = results["nomadworks_work_update"]
    detail = results["nomadworks_work_get"]
    assert receipt["operations_applied"] == 3 and receipt["status"] == "blocked" and receipt["blockers"], receipt
    assert detail["objective"] == "Reproduce export failure" and detail["assigned_to"] == "tech_lead", detail
    assert detail["history"][-1]["to"] == "blocked" and detail["tree_read_complete"], detail
    print("PASS: PMA recorded brief, assignment and transition in one call and read status with evidence.")


def run(tmp, model):
    project = tmp / "project"
    model.project = project
    additions = project / ".nomadworks/agent-additions"
    additions.mkdir(parents=True)
    for agent, label in [("product_manager", "pma"), ("workflow_runner", "runner"), ("tech_lead", "lead"), ("business_analyst", "ba"), ("developer", "dev"), ("qa_engineer", "qa"), ("roundtable_host", "host")]:
        (additions / f"{agent}.md").write_text("SMOKE_ROLE_" + label)
    (project / ".nomadworks/nomadworks.yaml").write_text(
        "enabled: true\nteam_mode: full\n" + ("features:\n  keep_builtin_agents: true\n" if model.catalog else ""))
    (project / "opencode.json").write_text(json.dumps({
        "plugins": [os.getenv("NOMADWORKS_SMOKE_PACKAGE", str(ROOT))], "model": "fixture/tester", "experimental": {"subagent_depth": 1},
        "compaction": {"auto": False}, "providers": {"fixture": {"name": "Fixture",
        "package": "@opencode/ai/providers/openai-compatible",
        "settings": {"baseURL": f"http://127.0.0.1:{model.server_port}/v1", "apiKey": "fixture"},
        "models": {"tester": {"name": "Test", "capabilities": {"tools": True}, "limit": {"context": 200000, "output": 4096}}}}}}))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    password = secrets.token_hex(20)
    env = {k: v for k, v in os.environ.items() if not k.startswith("OPENCODE_")}
    env.update({f"XDG_{key}_HOME": str(tmp / key.lower()) for key in ("CONFIG", "STATE", "DATA", "CACHE")})
    env["OPENCODE_PASSWORD"] = password
    def start_server():
        return subprocess.Popen(["opencode", "serve", "--hostname", "127.0.0.1", "--port", str(port)],
                                cwd=project, env=env, stdout=subprocess.DEVNULL)
    server = start_server()

    def api(route, data=None):
        req = urllib.request.Request(f"http://127.0.0.1:{port}/api/{route}",
            headers={"Authorization": "Basic " + base64.b64encode(f"opencode:{password}".encode()).decode(),
                     "Content-Type": "application/json"}, data=None if data is None else json.dumps(data).encode())
        with urllib.request.urlopen(req, timeout=5) as res:
            return json.loads(res.read())

    try:
        eventually(lambda: api("info"), "service startup")
        if model.catalog:
            check_catalog(project, api, model)
            return
        pma = api("session", {"agent": "product_manager", "location": {"directory": str(project)}})["data"]["id"]
        context = lambda: api(f"session/{pma}/context")["data"]
        synthetic = lambda sid: [m["text"] for m in api(f"session/{sid}/context")["data"] if m["type"] == "synthetic"]
        # While running, progress is a live SSE event, not a field guaranteed
        # to be present in a fresh message-history snapshot.
        progress = {}
        subscribed = threading.Event()
        def watch_progress():
            req = urllib.request.Request(f"http://127.0.0.1:{port}/api/event?types=session.tool.progress",
                headers={"Authorization": "Basic " + base64.b64encode(f"opencode:{password}".encode()).decode()})
            with urllib.request.urlopen(req, timeout=30) as stream:
                for line in stream:
                    if not line.startswith(b"data:"):
                        continue
                    event = json.loads(line[5:])
                    subscribed.set()
                    if event["type"] == "session.tool.progress":
                        data = event["data"]
                        progress[(data["sessionID"], data["id"])] = data["metadata"]
        threading.Thread(target=watch_progress, daemon=True).start()
        assert subscribed.wait(5), "No live event connection"
        api(f"session/{pma}/prompt", {"text": "Start the review."})
        if model.roundtable:
            summary = project / "nomadworks/discussions/roundtables/ROUNDTABLE-001.md"
            interrupted = model.interrupt_qa or model.interrupt_host
            if interrupted:
                eventually(lambda: attempts.get("qa") == 2, "last turn in progress")
                host = api("session?parentID=" + pma)["data"][0]["id"]
                qa = next(s for s in api("session?parentID=" + host)["data"] if s["agent"] == "qa_engineer")
                api(f"session/{host if model.interrupt_host else qa['id']}/interrupt", {"resume": False})
                qa_ready.set()
                eventually(lambda: any(('"resume_id":"ROUNDTABLE-001"' in text or
                                       ('state="cancelled"' in text and "resume_id=ROUNDTABLE-001" in text)) for text in synthetic(pma)), "failure with resume instruction")
                eventually(lambda: all(api(f"session/{sid}")["data"].get("outcome") for sid in (host, qa["id"])), "interrupted sessions stopped")
                assert not summary.exists()
                if model.interrupt_qa:
                    server.terminate()
                    server.wait(10)
                    server = start_server()
                    eventually(lambda: api("info"), "service startup")
                api(f"session/{pma}/prompt", {"text": "RESUME_TABLE"})
            eventually(lambda: summary.exists() and any(str(summary.relative_to(project)) in t for t in synthetic(pma)), "round table saved and reported")
            hosts = api("session?parentID=" + pma)["data"]
            assert len(hosts) == 1 and hosts[0]["agent"] == "roundtable_host"
            children = api("session?parentID=" + hosts[0]["id"])["data"]
            assert sorted(s["agent"] for s in children) == ["qa_engineer", "tech_lead"]
            # A child's late cancellation notice can wake an interrupted host once.
            expected_host_calls = (4, 5) if model.interrupt_host else (5,) if model.interrupt_qa else (3,)
            assert attempts["host"] in expected_host_calls, attempts
            assert attempts["lead"] == 2 and attempts["qa"] == (3 if interrupted else 2), attempts
            reports = synthetic(pma)
            assert sum(str(summary.relative_to(project)) in text for text in reports) == 1, reports
            if not model.interrupt_host:
                assert len(reports) == (2 if interrupted else 1), reports
            assert "Both specialists" in summary.read_text()
            print("PASS: one hidden host, two reusable native children, four turns, verified summary and one completion report.")
            return
        reservation = project / ".nomadworks/runtime/implementation.json"
        eventually(lambda: reservation.exists() and json.loads(reservation.read_text()).get("runner"), "native launch")
        owner = json.loads(reservation.read_text())
        runner = owner["runner"]
        info = api(f"session/{runner}")["data"]
        assert info.get("parentID") == pma and info["title"].startswith("[WR]")
        eventually(lambda: attempts.get("lead", 0) and attempts.get("qa", 0), "both leaf calls executing")
        native = api("session?parentID=" + runner)["data"]
        assert {s["agent"] for s in native} == {"qa_engineer", "tech_lead"}
        for s in native:
            assert s["title"].startswith(("[QA]", "[TL]"))
            assert {"action":"subagent", "resource":"*", "effect":"deny"} in s["permissions"]
        def child_calls():
            return [part for m in api(f"session/{runner}/message?type=assistant&limit=10")["data"] if m["type"] == "assistant"
                    for part in m["content"] if part["type"] == "tool" and part["name"] == "subagent"]
        running = child_calls()
        assert len(running) == 2 and all(p["state"]["status"] == "running" for p in running)
        eventually(lambda: {progress.get((runner, p["id"]), {}).get("sessionID") for p in running} == {s["id"] for s in native},
                   "native child IDs in live tool progress")
        assert {p["state"]["input"]["agent"] for p in running} == {"qa_engineer", "tech_lead"}
        if model.interrupt_qa:
            qa = next(s["id"] for s in native if s["agent"] == "qa_engineer")
            api(f"session/{qa}/interrupt", {"resume": False})
        qa_ready.set()
        qa_outcome = "interrupted" if model.interrupt_qa else "succeeded"
        eventually(lambda: any(s.get("outcome")==qa_outcome and s["agent"]=="qa_engineer" for s in api("session?parentID="+runner)["data"]), "early QA idle")
        assert attempts["runner"] == 1 and not synthetic(pma)
        api(f"session/{pma}/prompt", {"text": "Unrelated question while the specialist is still busy."})
        def answered():
            history = context()
            boundary = next((i for i, m in enumerate(history) if m.get("text", "").startswith("Unrelated question")), None)
            return boundary is not None and any(m["type"] == "assistant" and m["time"].get("completed") for m in history[boundary+1:])
        eventually(answered, "PMA handling unrelated work")
        approval.set()
        expected = "QA cancelled; Tech Lead approved." if model.interrupt_qa else "Final recommendation: accept SCR-005."
        eventually(lambda: any(expected in t for t in synthetic(pma)), "runner recommendation without a PMA re-prompt")
        reports = synthetic(pma)
        assert len(reports) == 1 and attempts["runner"] == 2, reports
        assert {p["state"]["metadata"]["sessionID"] for p in child_calls() if p["state"]["status"] == "completed"} == {s["id"] for s in native}
        assert json.loads(reservation.read_text()) == owner
        print("PASS: both leaf specialists ran concurrently, QA did not wake PMA early, and PMA received one native runner recommendation.")
        api(f"session/{pma}/prompt", {"text": "ROOT_TIMING_CHECK: delegate direct reviews."})
        def direct_states():
            return {part["state"]["input"]["agent"]: part["state"]["status"]
                    for msg in context() if msg["type"] == "assistant" for part in msg["content"]
                    if part["type"] == "tool" and part["name"] == "subagent" and "TIMING_LEAF" in
                    str(part["state"].get("input", {}).get("prompt", ""))}
        eventually(lambda: direct_states() == {"developer": "completed", "qa_engineer": "completed"},
                   "root PMA receives both launch receipts before the specialists finish")
        timing_release.set()
        print("PASS: root PMA calls to Developer and QA both returned background receipts.")
    finally:
        qa_ready.set()
        approval.set()
        timing_release.set()
        server.terminate()
        try:
            server.wait(5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--interrupt-qa", action="store_true", help="Interrupt QA while the second specialist is running.")
    parser.add_argument("--roundtable", action="store_true", help="Exercise the standalone native round table instead.")
    parser.add_argument("--catalog", action="store_true", help="Check real Code Mode discovery for retained and managed agents.")
    parser.add_argument("--interrupt-host", action="store_true", help="Interrupt the round-table host, then resume the discussion.")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="nomadworks-native-") as directory:
        with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Model) as model:
            model.interrupt_qa = args.interrupt_qa
            model.roundtable = args.roundtable
            model.catalog = args.catalog
            model.direct = {}
            model.interrupt_host = args.interrupt_host
            threading.Thread(target=model.serve_forever, daemon=True).start()
            try:
                run(Path(directory).resolve(), model)
            finally:
                model.shutdown()
