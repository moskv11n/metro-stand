import json
from collections import defaultdict
from heapq import heappop, heappush
from pathlib import Path

NETWORK_SOURCE = Path(__file__).with_name("network.json")
NETWORK = json.loads(NETWORK_SOURCE.read_text())
STATION_BY_ID = {station["id"]: station for station in NETWORK["stations"]}
ADJACENCY = defaultdict(list)
for start, end, transfer in NETWORK["edges"]:
    ADJACENCY[start].append((end, transfer))
    ADJACENCY[end].append((start, transfer))


def install_stations(db):
    db.executemany(
        "INSERT OR IGNORE INTO stations(id,name,line) VALUES (?,?,?)",
        ((station["id"], station["name"], station["line"]) for station in NETWORK["stations"]),
    )


def route(start, end):
    """Choose the lowest-cost route, with an extra cost for transfers."""
    queue = [(0, start, ())]
    visited = set()
    while queue:
        cost, current, previous = heappop(queue)
        if current in visited:
            continue
        visited.add(current)
        path = (*previous, current)
        if current == end:
            return path
        for neighbor, transfer in ADJACENCY[current]:
            if neighbor not in visited:
                heappush(queue, (cost + (3 if transfer else 1), neighbor, path))
    return ()
