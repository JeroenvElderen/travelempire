/** Road-class fallback limits in km/h when no usable posted speed is known. */
export const HARD_CODED_SPEED_LIMITS:Readonly<Record<string,number>>={
 motorway:130,motorway_link:60,
 trunk:110,trunk_link:60,
 primary:90,primary_link:50,
 secondary:80,secondary_link:45,
 tertiary:70,tertiary_link:40,
 residential:50,living_street:20,
 unclassified:70,service:30,
 parking:10,access:10,
 road:50,pedestrian:10,track:30,path:10,footway:10,cycleway:15,
};
export function hardcodedRoadSpeedKph(highway:unknown):number{
 const type=String(highway??'residential').toLowerCase();
 return HARD_CODED_SPEED_LIMITS[type]??50;
}

/** Accept explicit numeric OSM limits (including mph) and walking speed.
 * Conditional/symbolic country rules cannot be inferred safely from a tag
 * alone. Keep a conservative road-class fallback instead. */
export function parsePostedSpeedKph(value:unknown):number|undefined{
 if(typeof value==='string'&&value.trim().toLowerCase()==='walk')return 5;
 const match=String(value??'').trim().match(/^(\d+(?:\.\d+)?)\s*(mph|km\/?h|kph)?$/i);
 if(!match)return;
 const speed=Number(match[1])*(match[2]?.toLowerCase()==='mph'?1.609344:1);
 return Number.isFinite(speed)&&speed>=5&&speed<=240?Math.min(160,speed):undefined;
}
export function importedRoadSpeedKph(road:{highway?:unknown;speed?:unknown;speedForward?:unknown;speedBackward?:unknown},forward=true):number{
 return parsePostedSpeedKph(forward?road.speedForward:road.speedBackward)??parsePostedSpeedKph(road.speed)??hardcodedRoadSpeedKph(road.highway);
}
