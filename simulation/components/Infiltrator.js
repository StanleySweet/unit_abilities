function Infiltrator() {}

Infiltrator.prototype.Schema = "<empty/>";

Infiltrator.prototype.Init = function()
{
	this.active = false;
	this.target = INVALID_ENTITY;
	this.startTime = 0;
	this.duration = 0;
	this.resourceType = "";
	this.amount = 0;
	this.escapeDistance = 8;
	this.stolenFrom = INVALID_PLAYER;
	this.hiddenPosition = undefined;
	this.hidden = false;
	this.entryPath = [];
	this.exitPath = [];
	this.scriptedPath = [];
	this.pathIndex = 0;
	this.pathProximity = 0.75;
	// Furthest the unit may stall from the first waypoint and still walk in.
	this.doorReach = 5;
	this.wasControllable = undefined;
	// Where an interrupted unit is put so it does not stay inside the building.
	this.outside = undefined;
	this.hiddenVisionMarker = INVALID_ENTITY;
};

Infiltrator.prototype.IsInfiltrating = function()
{
	return this.active;
};

Infiltrator.prototype.GetProgress = function()
{
	if (!this.active || !this.duration)
		return 0;

	if (!this.hidden)
		return 0;

	const cmpTimer = Engine.QueryInterface(SYSTEM_ENTITY, IID_Timer);
	if (!cmpTimer)
		return 0;

	return Math.max(0, Math.min(1, (cmpTimer.GetTime() - this.startTime) / this.duration));
};

Infiltrator.prototype.GetStolenFrom = function()
{
	return this.stolenFrom;
};

/**
 * Sends the unit in; UnitAI's INFILTRATE states drive the rest.
 */
Infiltrator.prototype.StartInfiltration = function(target, data)
{
	if (this.active || target === undefined || target == INVALID_ENTITY)
		return false;

	const cmpTimer = Engine.QueryInterface(SYSTEM_ENTITY, IID_Timer);
	const cmpUnitAI = Engine.QueryInterface(this.entity, IID_UnitAI);
	if (!cmpTimer || !cmpUnitAI)
		return false;

	this.active = true;
	this.target = target;
	this.startTime = cmpTimer.GetTime();
	this.duration = Math.max(1, +data.duration || 5000);
	this.resourceType = data.resourceType || "metal";
	this.amount = Math.max(1, +data.amount || 1);
	this.escapeDistance = Math.max(0, +data.escapeDistance || 8);

	const cmpTargetOwnership = Engine.QueryInterface(target, IID_Ownership);
	this.stolenFrom = cmpTargetOwnership ? cmpTargetOwnership.GetOwner() : INVALID_PLAYER;
	this.hiddenPosition = undefined;
	this.entryPath = [];
	this.exitPath = [];

	const cmpInfiltrationEntrance = typeof IID_InfiltrationEntrance == "undefined" ? null :
		Engine.QueryInterface(target, IID_InfiltrationEntrance);
	if (cmpInfiltrationEntrance)
	{
		this.entryPath = cmpInfiltrationEntrance.GetEntryPath();
		this.exitPath = cmpInfiltrationEntrance.GetExitPath();
	}

	cmpUnitAI.AddOrder("Infiltrate", { "target": target, "force": true }, false);
	return true;
};

Infiltrator.prototype.GetDoor = function()
{
	return this.entryPath[0];
};

Infiltrator.prototype.GetDistanceToDoor = function()
{
	const cmpPosition = Engine.QueryInterface(this.entity, IID_Position);
	return cmpPosition.GetPosition2D().distanceTo(this.entryPath[0]);
};

Infiltrator.prototype.IsTargetStanding = function()
{
	const cmpPosition = Engine.QueryInterface(this.target, IID_Position);
	return !!cmpPosition && cmpPosition.IsInWorld();
};

/**
 * Take the unit off the map for the duration.
 */
Infiltrator.prototype.Hide = function()
{
	const cmpTimer = Engine.QueryInterface(SYSTEM_ENTITY, IID_Timer);
	this.hidden = true;
	this.startTime = cmpTimer.GetTime();

	const cmpInfiltrationManager = typeof IID_InfiltrationManager == "undefined" ? null :
		Engine.QueryInterface(SYSTEM_ENTITY, IID_InfiltrationManager);
	if (cmpInfiltrationManager)
		cmpInfiltrationManager.Register(this.target, this.entity, this.startTime, this.duration);

	const cmpPosition = Engine.QueryInterface(this.entity, IID_Position);
	if (cmpPosition && cmpPosition.IsInWorld())
	{
		this.hiddenPosition = cmpPosition.GetPosition2D();
		this.SpawnHiddenVisionMarker(this.hiddenPosition);
		cmpPosition.MoveOutOfWorld();
	}
	this.RegenerateStatusBars();
};

Infiltrator.prototype.IsDone = function()
{
	const cmpTimer = Engine.QueryInterface(SYSTEM_ENTITY, IID_Timer);
	return !this.IsTargetStanding() || cmpTimer.GetTime() - this.startTime >= this.duration;
};

/**
 * Bring the unit back where it vanished, or at the start of the exit path.
 */
Infiltrator.prototype.Reappear = function()
{
	if (!this.hidden)
		return;
	this.hidden = false;
	this.DestroyHiddenVisionMarker();

	const cmpInfiltrationManager = typeof IID_InfiltrationManager == "undefined" ? null :
		Engine.QueryInterface(SYSTEM_ENTITY, IID_InfiltrationManager);
	if (cmpInfiltrationManager)
		cmpInfiltrationManager.Unregister(this.target, this.entity);

	const cmpPosition = Engine.QueryInterface(this.entity, IID_Position);
	const start = this.exitPath[0] || this.hiddenPosition;
	if (cmpPosition && start)
		cmpPosition.JumpTo(start.x, start.y);
	this.RegenerateStatusBars();
};

Infiltrator.prototype.GiveLoot = function()
{
	if (!this.IsTargetStanding())
		return;

	const stolenAmount = this.StealResources();
	const cmpResourceGatherer = Engine.QueryInterface(this.entity, IID_ResourceGatherer);
	if (cmpResourceGatherer && stolenAmount > 0)
	{
		cmpResourceGatherer.DropResources();
		cmpResourceGatherer.GiveResources([{
			"type": this.resourceType,
			"amount": stolenAmount
		}]);
	}
};

/**
 * Point away from the building to walk to when there is no exit path.
 */
Infiltrator.prototype.GetEscapePoint = function()
{
	const cmpTargetPosition = Engine.QueryInterface(this.target, IID_Position);
	if (!this.hiddenPosition || !cmpTargetPosition || !cmpTargetPosition.IsInWorld())
		return undefined;

	let direction = Vector2D.sub(this.hiddenPosition, cmpTargetPosition.GetPosition2D());
	direction = direction.length() ? direction.normalize() : new Vector2D(1, 0);
	return Vector2D.add(this.hiddenPosition, direction.mult(this.escapeDistance));
};

Infiltrator.prototype.GetWayOut = function()
{
	return this.exitPath[this.exitPath.length - 1] || this.entryPath[0];
};

/**
 * No orders and no obstruction: the unit is going through the footprint.
 */
Infiltrator.prototype.Lock = function(outside)
{
	this.outside = outside;

	const cmpIdentity = Engine.QueryInterface(this.entity, IID_Identity);
	if (cmpIdentity && this.wasControllable === undefined)
	{
		this.wasControllable = cmpIdentity.IsControllable();
		cmpIdentity.SetControllable(false);
	}

	const cmpObstruction = Engine.QueryInterface(this.entity, IID_Obstruction);
	if (cmpObstruction)
		cmpObstruction.SetActive(false);
};

Infiltrator.prototype.StartWalk = function(points)
{
	this.scriptedPath = points;
	this.pathIndex = 0;
};

Infiltrator.prototype.GetWalkSpeed = function()
{
	const cmpUnitMotion = Engine.QueryInterface(this.entity, IID_UnitMotion);
	return cmpUnitMotion ? cmpUnitMotion.GetWalkSpeed() : 8;
};

/**
 * Advance in a straight line. @return true once the path is walked.
 */
Infiltrator.prototype.WalkStep = function(interval)
{
	const cmpPosition = Engine.QueryInterface(this.entity, IID_Position);

	// Ability animations can reset to idle.
	const cmpVisual = Engine.QueryInterface(this.entity, IID_Visual);
	if (cmpVisual && cmpVisual.GetAnimationName() != "walk")
		cmpVisual.SelectAnimation("walk", false, this.GetWalkSpeed());

	let budget = this.GetWalkSpeed() * interval / 1000;
	let position = cmpPosition.GetPosition2D();
	let angle;
	while (this.pathIndex < this.scriptedPath.length && budget > 0)
	{
		const waypoint = this.scriptedPath[this.pathIndex];
		const distance = position.distanceTo(waypoint);
		if (distance > 0.001)
			angle = position.angleTo(waypoint);
		if (distance <= budget)
		{
			position = waypoint;
			++this.pathIndex;
		}
		else
			position = Vector2D.add(position, Vector2D.sub(waypoint, position).normalize().mult(budget));
		budget -= distance;
	}

	if (angle !== undefined)
		cmpPosition.MoveAndTurnTo(position.x, position.y, angle);

	return this.pathIndex >= this.scriptedPath.length;
};

/**
 * The order is over, whether it ran to the end or was replaced.
 */
Infiltrator.prototype.End = function()
{
	this.Reappear();

	if (this.wasControllable !== undefined)
	{
		const cmpIdentity = Engine.QueryInterface(this.entity, IID_Identity);
		cmpIdentity.SetControllable(this.wasControllable);
		this.wasControllable = undefined;
	}
	const cmpPosition = Engine.QueryInterface(this.entity, IID_Position);
	if (this.outside && cmpPosition && cmpPosition.IsInWorld())
		cmpPosition.JumpTo(this.outside.x, this.outside.y);
	this.outside = undefined;
	const cmpObstruction = Engine.QueryInterface(this.entity, IID_Obstruction);
	if (cmpObstruction)
		cmpObstruction.SetActive(true);

	const target = this.target;
	this.active = false;
	this.target = INVALID_ENTITY;
	this.hiddenPosition = undefined;
	this.entryPath = [];
	this.exitPath = [];
	this.scriptedPath = [];

	this.RegenerateStatusBars();
	// The target is cleared by now, redraw it too so its bar goes away.
	if (target != INVALID_ENTITY)
		this.RegenerateStatusBarsOn(target);
};

Infiltrator.prototype.StealResources = function()
{
	if (this.stolenFrom == INVALID_PLAYER ||
		typeof IID_PlayerManager == "undefined" ||
		typeof IID_Player == "undefined")
		return this.amount;

	const cmpPlayerManager = Engine.QueryInterface(SYSTEM_ENTITY, IID_PlayerManager);
	if (!cmpPlayerManager)
		return this.amount;

	const playerEntity = cmpPlayerManager.GetPlayerByID(this.stolenFrom);
	const cmpPlayer = Engine.QueryInterface(playerEntity, IID_Player);
	if (!cmpPlayer || typeof cmpPlayer.GetResourceCounts != "function")
		return this.amount;

	const resourceCounts = cmpPlayer.GetResourceCounts();
	const available = Math.max(0, +(resourceCounts?.[this.resourceType] ?? 0));
	const stolenAmount = Math.min(this.amount, available);
	resourceCounts[this.resourceType] = available - stolenAmount;
	return stolenAmount;
};

Infiltrator.prototype.RegenerateStatusBars = function()
{
	this.RegenerateStatusBarsOn(this.entity);
	if (this.target != INVALID_ENTITY)
		this.RegenerateStatusBarsOn(this.target);
};

Infiltrator.prototype.RegenerateStatusBarsOn = function(entity)
{
	if (typeof IID_StatusBars == "undefined")
		return;

	const cmpStatusBars = Engine.QueryInterface(entity, IID_StatusBars);
	if (cmpStatusBars && typeof cmpStatusBars.RegenerateSprites == "function")
		cmpStatusBars.RegenerateSprites();
};

Infiltrator.prototype.OnDestroy = function()
{
	const cmpInfiltrationManager = typeof IID_InfiltrationManager == "undefined" ? null :
		Engine.QueryInterface(SYSTEM_ENTITY, IID_InfiltrationManager);
	if (cmpInfiltrationManager && this.hidden)
		cmpInfiltrationManager.Unregister(this.target, this.entity);
	this.DestroyHiddenVisionMarker();
};

Infiltrator.prototype.SpawnHiddenVisionMarker = function(position)
{
	this.DestroyHiddenVisionMarker();

	if (!position || typeof Engine.AddEntity != "function")
		return;

	const marker = Engine.AddEntity("special/unit_abilities/infiltrator_revealer");
	if (marker === undefined || marker == INVALID_ENTITY)
		return;

	const cmpOwnership = Engine.QueryInterface(this.entity, IID_Ownership);
	const cmpMarkerOwnership = Engine.QueryInterface(marker, IID_Ownership);
	if (cmpOwnership && cmpMarkerOwnership)
		cmpMarkerOwnership.SetOwner(cmpOwnership.GetOwner());

	const cmpVision = Engine.QueryInterface(this.entity, IID_Vision);
	const cmpModifiersManager = Engine.QueryInterface(SYSTEM_ENTITY, IID_ModifiersManager);
	if (cmpVision && cmpModifiersManager)
		cmpModifiersManager.AddModifiers("infiltrator_vision",
			{ "Vision/Range": [{ "replace": cmpVision.GetRange() }] }, marker);

	const cmpMarkerPosition = Engine.QueryInterface(marker, IID_Position);
	if (cmpMarkerPosition && typeof cmpMarkerPosition.JumpTo == "function")
		cmpMarkerPosition.JumpTo(position.x, position.y);

	this.hiddenVisionMarker = marker;
};

Infiltrator.prototype.DestroyHiddenVisionMarker = function()
{
	if (this.hiddenVisionMarker == INVALID_ENTITY)
		return;

	if (typeof Engine.DestroyEntity == "function")
		Engine.DestroyEntity(this.hiddenVisionMarker);

	this.hiddenVisionMarker = INVALID_ENTITY;
};

Engine.RegisterComponentType(IID_Infiltrator, "Infiltrator", Infiltrator);
