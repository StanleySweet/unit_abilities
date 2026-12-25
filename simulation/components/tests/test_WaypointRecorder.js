Engine.LoadComponentScript("interfaces/WaypointRecorder.js");
Engine.LoadComponentScript("WaypointRecorder.js");

const building = 501;
let inWorld = true;
let rotation = 0;

AddMock(building, IID_Position, {
	"IsInWorld": () => inWorld,
	"GetPosition2D": () => new Vector2D(100, 200),
	"GetRotation": () => ({ "y": rotation })
});

const cmpWaypointRecorder = ConstructComponent(building, "WaypointRecorder");
TS_ASSERT(cmpWaypointRecorder.RecordWaypoint("entry", new Vector2D(92, 200)));
TS_ASSERT(cmpWaypointRecorder.RecordWaypoint("entry", new Vector2D(96, 201.5)));
TS_ASSERT_EQUALS(cmpWaypointRecorder.FormatWaypointList("entry"), "-8 0; -4 1.5");

TS_ASSERT(cmpWaypointRecorder.RecordWaypoint("exit", new Vector2D(88, 200)));
TS_ASSERT_EQUALS(cmpWaypointRecorder.FormatWaypointList("exit"), "-12 0");

TS_ASSERT(cmpWaypointRecorder.ClearWaypoints("entry"));
TS_ASSERT_EQUALS(cmpWaypointRecorder.FormatWaypointList("entry"), "");

rotation = Math.PI / 2;
TS_ASSERT(cmpWaypointRecorder.RecordWaypoint("entry", new Vector2D(108, 200)));
TS_ASSERT_EQUALS(cmpWaypointRecorder.FormatWaypointList("entry"), "0 8");

inWorld = false;
TS_ASSERT(!cmpWaypointRecorder.RecordWaypoint("entry", new Vector2D(90, 200)));
