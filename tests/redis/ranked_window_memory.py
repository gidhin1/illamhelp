"""Measure one million live-window equivalents in 16 sequential, isolated Redis shard samples."""
import statistics
import subprocess

IMAGE = "redis@sha256:d146f83b1e0f02fc27c26a50cee39338c736674c5959db84363e6ae3cd9e02d2"
SHARDS = 16
PER_SHARD = 62_500
BATCH = 2_500
FILL = """
local ids={}
for i=1,200 do ids[i]=string.sub(redis.sha1hex(tostring(i)),1,16) end
local payload=table.concat(ids)
for i=tonumber(ARGV[1]),tonumber(ARGV[2]) do
  local u=redis.sha1hex(ARGV[3]..':'..i)
  local key='illamhelp:ranked:'..u:sub(1,8)..'-'..u:sub(9,12)..'-'..u:sub(13,16)..'-'..u:sub(17,20)..'-'..u:sub(21,32)
  redis.call('PSETEX',key,600000,payload)
end
return redis.call('DBSIZE')
"""


def command(*args):
    return subprocess.check_output(args, text=True).strip()


def main():
    # Only this script's network-isolated, memory-limited disposable instance is touched.
    container = command("docker", "run", "--rm", "--detach", "--network", "none", "--memory", "384m",
                        IMAGE, "redis-server", "--save", "", "--appendonly", "no", "--maxmemory", "320mb")
    def redis(*args):
        return command("docker", "exec", container, "redis-cli", "--raw", *map(str, args))

    def memory():
        return int(dict(line.split(":", 1) for line in redis("INFO", "memory").splitlines() if ":" in line)["used_memory"])

    try:
        deltas = []
        for shard in range(SHARDS):
            assert redis("FLUSHDB", "SYNC") == "OK"
            baseline = memory()
            for start in range(1, PER_SHARD + 1, BATCH):
                assert int(redis("EVAL", FILL, 0, start, start+BATCH-1, shard)) == start+BATCH-1
            deltas.append(memory() - baseline)
        print(f"{SHARDS} samples × {PER_SHARD} windows × 200 IDs; mean {statistics.mean(deltas)/PER_SHARD:.1f} bytes/window")
        print(f"Shard deltas {min(deltas):,}–{max(deltas):,} bytes; forecast total {sum(deltas):,} bytes "
              f"({sum(deltas)/2**30:.2f} GiB), excluding replication and deployment headroom.")
    finally:
        command("docker", "stop", container)


if __name__ == "__main__":
    main()
