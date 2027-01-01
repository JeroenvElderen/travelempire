/** Unconditional motor-vehicle turn restrictions with a single OSM via node.
 * The original OSM way/node identifiers are retained, never inferred from
 * proximity. Conditional and multi-via/via-way relations are not flattened. */
export type RoadTurnRestriction={
 via:number;fromWay:number;toWays:number[];
 restriction:string;mode:'all'|'car'|'taxi';
};
export type OSMRestrictionRelation={
 type:'relation';id:number;tags?:Record<string,string>;
 members?:{type:string;ref:number;role:string}[];
};
const valid=(value:unknown):value is string=>typeof value==='string'&&/^(no|only)_[a-z_]+$/.test(value);
export function parseTurnRestrictions(relations:readonly OSMRestrictionRelation[]):Map<number,RoadTurnRestriction[]>{
 const byWay=new Map<number,RoadTurnRestriction[]>();
 for(const relation of relations){
  const tags=relation.tags??{};
  if(!/^restriction(?::.*)?$/.test(tags.type??'')||!Array.isArray(relation.members))continue;
  const via=relation.members.filter(m=>m.role==='via');
  const from=relation.members.filter(m=>m.role==='from'&&m.type==='way');
  const to=relation.members.filter(m=>m.role==='to'&&m.type==='way');
  if(via.length!==1||via[0].type!=='node'||!from.length||!to.length||
   ![...via,...from,...to].every(m=>Number.isSafeInteger(m.ref)&&m.ref>0))continue;
  const except=new Set((tags.except??'').toLowerCase().split(/[;,]/).map(s=>s.trim()));
  const base=tags['restriction:motorcar']??tags['restriction:motor_vehicle']??tags['restriction:vehicle']??tags.restriction;
  const taxiSpecific=tags['restriction:taxi']??tags['restriction:psv'];
  const car=except.has('motorcar')||except.has('motor_vehicle')||except.has('vehicle')?undefined:base;
  const taxi=taxiSpecific??(except.has('taxi')||except.has('psv')?undefined:car);
  const modes:{restriction:string;mode:RoadTurnRestriction['mode']}[]=[];
  if(valid(car)&&car===taxi)modes.push({restriction:car,mode:'all'});
  else{
   if(valid(car))modes.push({restriction:car,mode:'car'});
   if(valid(taxi))modes.push({restriction:taxi,mode:'taxi'});
  }
  const toWays=[...new Set(to.map(m=>m.ref))].sort((a,b)=>a-b);
  for(const entry of from){
   const rules=byWay.get(entry.ref)??[];
   for(const mode of modes)rules.push({via:via[0].ref,fromWay:entry.ref,toWays,...mode});
   if(rules.length)byWay.set(entry.ref,rules);
  }
 }
 return byWay;
}
