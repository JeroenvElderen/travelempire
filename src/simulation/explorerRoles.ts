import type {Taxi} from './taxi';

export type SpecialistExplorerRole='highway'|'primary'|'secondary'|'residential'|'poi';
export const SPECIALIST_EXPLORERS:ReadonlyArray<{
 role:SpecialistExplorerRole;name:string;description:string;
}>=[
 {role:'highway',name:'Highway Explorer',description:'Discovers all legal drivable roads; no road-class restrictions'},
 {role:'primary',name:'Primary Explorer',description:'Discovers all legal drivable roads; no road-class restrictions'},
 {role:'secondary',name:'Secondary Explorer',description:'Discovers all legal drivable roads; no road-class restrictions'},
 {role:'residential',name:'Local Street Explorer',description:'Discovers all legal drivable roads; no road-class restrictions'},
 {role:'poi',name:'Service Explorer',description:'Discovers all legal drivable roads; no road-class restrictions'},
];

// The role is a legacy vehicle identity/appearance, not a road permission.
const drivable=new Set(['motorway','motorway_link','trunk','trunk_link','primary','primary_link','secondary','secondary_link','tertiary','tertiary_link','residential','living_street','unclassified','road','track','service','rural']);
export const explorerClassEligible=(_role:Taxi['explorerRole'],highway?:string):boolean=>
 !highway||drivable.has(highway);
export const specialistLabel=(role:Taxi['explorerRole'])=>
 SPECIALIST_EXPLORERS.find(v=>v.role===role)?.name??'Explorer';

/** All existing and future road explorers use the same all-road tier. */
export const specialistFallbackRoles=(_role:Taxi['explorerRole']):Taxi['explorerRole'][]=>['balanced'];
