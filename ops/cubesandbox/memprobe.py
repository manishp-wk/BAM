import time, sys, os, mmap
def touch(mb, label):
    n = mb * 1024 * 1024
    t = time.perf_counter(); b = bytearray(n); t_alloc = time.perf_counter() - t
    t = time.perf_counter()
    for i in range(0, n, 4096): b[i] = 1
    first = time.perf_counter() - t
    t = time.perf_counter()
    for i in range(0, n, 4096): b[i] = 2
    second = time.perf_counter() - t
    print(f"{label} {mb:4d}MB alloc {t_alloc:.3f}s first-touch {first:.3f}s second-touch {second:.3f}s")
for mb in (25, 50, 100, 200, 400, 700): touch(mb, "py-bytearray")
# the same through mmap anonymous memory, and after freeing (does the guest reuse already-faulted pages?)
import ctypes
for round_ in (1, 2):
    touch(200, f"round{round_}-200MB")
print("MemTotal/MemFree kB:", [l.split()[1] for l in open('/proc/meminfo') if l.startswith(('MemTotal','MemFree'))])
print("THP:", open('/sys/kernel/mm/transparent_hugepage/enabled').read().strip())
