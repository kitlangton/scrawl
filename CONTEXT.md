# Scrawl

## Routing

**Capture**:
One recording, compiled into a `.scrawl` bundle.

**Destination**:
Where a capture is delivered: an OpenCode session, on this Mac or the agent host. The clipboard always gets the capture as well, so "no destination" means clipboard only.
_Avoid_: target (that's what was recorded)

**Recorded destination**:
The session a recording carries: a ScrawlKit timeline's top-level `session`, or the destination an earlier routing wrote into `scrawl.json`. The session that was merely on screen (`context.session`, OpenCode Desktop's viewed session) is not a recorded destination.

**Ladder**:
How a Mac capture of a browser tab is routed: the page's registration, else the loopback port's folder, and the newest session there.
