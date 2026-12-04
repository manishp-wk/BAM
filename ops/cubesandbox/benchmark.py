#!/usr/bin/env python3
"""Representative workloads: the same payload in a native container of the runtime image and in a CubeSandbox microVM (nested KVM).

  benchmark.py [--runs 3]       needs docker, the SDK and CUBE_API_URL/CUBE_API_KEY/CUBE_PROXY_NODE_IP/CUBE_PROXY_PORT_HTTP/CUBE_TEMPLATE_ALIAS

Workloads mirror what BAM actually runs in a sandbox (ADR 0023): interpreter start-up and imports, a CPU-bound loop, JSON work,
small-file I/O under /work, an embedded database (sqlite, the shape of the handoff/state queries), subprocess spawning, and a
memory touch. Each prints seconds; the script prints the median of N runs per environment and the microVM/native ratio, plus the
VM create-to-first-exec latency. Nothing is installed in the runtime image: the payload is plain standard library.
"""

from __future__ import annotations

import argparse
import statistics
import subprocess
import time
import os
import warnings

warnings.filterwarnings("ignore")
PAYLOAD = r'''
import json, os, sqlite3, subprocess, sys, tempfile, time
def t(name, fn):
    s = time.perf_counter(); fn(); print(f"{name} {time.perf_counter() - s:.4f}")
def cpu():
    s = 0
    for i in range(20_000_000): s += i * i
def jsonwork():
    d = {"k%d" % i: [i, str(i), {"a": i}] for i in range(20000)}
    for _ in range(15): json.loads(json.dumps(d))
def files():
    base = tempfile.mkdtemp(dir="/work" if os.path.isdir("/work") else None)
    for i in range(6000):
        with open(f"{base}/f{i}", "w") as fh: fh.write("x" * 512)
    n = 0
    for i in range(6000):
        with open(f"{base}/f{i}") as fh: n += len(fh.read())
def db():
    c = sqlite3.connect(":memory:"); c.execute("create table h (id integer primary key, skill text, payload text)")
    for i in range(60000): c.execute("insert into h (skill, payload) values (?, ?)", ("s%d" % (i % 50), '{"i": %d}' % i))
    for i in range(300): c.execute("select count(*) from h where skill = ?", ("s%d" % (i % 50),)).fetchone()
def spawn():
    for _ in range(150): subprocess.run([sys.executable, "-c", "pass"], check=True)
def mem():
    b = bytearray(400 * 1024 * 1024)
    for i in range(0, len(b), 4096): b[i] = 1
t("cpu_loop", cpu); t("json", jsonwork); t("small_files", files); t("sqlite", db); t("subprocess_spawn", spawn); t("memory_touch", mem)
'''
NATIVE = ["docker", "run", "--rm", "--network", "none", "--cpus", "1", "--memory", "1g", "--user", "10001", "--entrypoint", "python", "skill-runtime:local", "-c"]


def parse(out: str) -> dict[str, float]:
    return {l.split()[0]: float(l.split()[1]) for l in out.splitlines() if len(l.split()) == 2}


def native() -> dict[str, float]:
    import shutil
    import tempfile

    work = tempfile.mkdtemp(prefix="bench-", dir=os.environ.get("BENCH_DIR", "/srv/data/rehearsal"))
    os.chmod(work, 0o777)  # /work in the runtime image is not writable by uid 10001; the VM's is on its disk, so use a host disk dir
    try:
        cmd = [*NATIVE[:-1], "-v", f"{work}:/work", NATIVE[-1]]
        cmd = NATIVE[:3] + ["-v", f"{work}:/work"] + NATIVE[3:]
        return parse(subprocess.run([*cmd, PAYLOAD], capture_output=True, text=True, check=True).stdout)
    finally:
        # the container wrote as uid 10001: remove through a container, not as the invoking user
        subprocess.run(["docker", "run", "--rm", "-v", f"{work}:/w", "--entrypoint", "sh", "skill-runtime:local", "-c", "true"], capture_output=True)
        subprocess.run(["docker", "run", "--rm", "--user", "0", "-v", f"{work}:/w", "--entrypoint", "sh", "skill-runtime:local", "-c", "rm -rf /w/* /w/.[!.]*"], capture_output=True)
        shutil.rmtree(work, ignore_errors=True)


def microvm() -> tuple[dict[str, float], float]:
    import cubesandbox as cs
    cfg = cs.Config(api_url=os.environ["CUBE_API_URL"], api_key=os.environ["CUBE_API_KEY"], proxy_node_ip=os.environ["CUBE_PROXY_NODE_IP"],
                    proxy_port=int(os.environ.get("CUBE_PROXY_PORT_HTTP", "80")))
    t0 = time.perf_counter()
    box = cs.Sandbox.create(os.environ["CUBE_TEMPLATE_ALIAS"], timeout=300, config=cfg)
    try:
        box.commands.run("true", user="sbam")
        ready = time.perf_counter() - t0
        box.files.write("/work/bench.py", PAYLOAD, user="sbam")
        out = box.commands.run("python /work/bench.py", user="sbam", timeout=240).stdout
        return parse(out), ready
    finally:
        box.kill()


def main() -> None:
    ap = argparse.ArgumentParser(); ap.add_argument("--runs", type=int, default=3); a = ap.parse_args()
    nat = [native() for _ in range(a.runs)]
    vm_runs, ready = [], []
    for _ in range(a.runs):
        r, rd = microvm(); vm_runs.append(r); ready.append(rd)
    print(f"{'workload':18} {'native s':>9} {'microVM s':>10} {'ratio':>6}")
    for k in nat[0]:
        n, v = statistics.median(r[k] for r in nat), statistics.median(r[k] for r in vm_runs)
        print(f"{k:18} {n:9.3f} {v:10.3f} {v / n:6.2f}")
    print(f"VM create + first exec (median of {a.runs}): {statistics.median(ready):.2f}s")


if __name__ == "__main__":
    main()
