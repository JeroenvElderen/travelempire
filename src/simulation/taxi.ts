import {hardcodedRoadSpeedKph,parsePostedSpeedKph} from '../data/hardcodedSpeedLimits';
import {brakingEnvelope,cornerSpeedMps,drivingDynamics,integrateLegMotion} from './vehicleDynamics';
import {fareForDistance} from './demand';
import {regionalTrafficFactor,trafficGameTime,setTrafficGameTime} from './trafficConditions';
import {passengerCompatible,type PassengerKind} from './passengerProfiles';
import {passengerPickupSatisfaction} from './taxiAdvancedMatching';
import type {PassengerPlaceKind} from './passengerPlaces';
import {explorerClassEligible} from './explorerRoles';
import {forbiddenRoadTurn} from './roadTurnRules';
import type {RoadTurnRestriction} from '../data/osmTurnRestrictions';
import type {Company} from '../company';
export type Point=[number,number];
export type Taxi = {
  id: string;
  kind?: 'taxi' | 'explorer' | 'surveyor' | 'recovery';
  ferryVisitedPorts?: string[];
  ferryTrip?: {stage:'boarding'|'waiting'|'sailing';routeId:string;fromPortId:string;toPortId:string;boarding?:Point;geometry:Point[];destination:Point;durationGameMs:number;startedGameMs?:number;departureGameMs?:number;serviceStartGameMs?:number;fromInitialPort?:boolean;ticketEuros:number;seedRoadId?:string};
  poiTargetId?:string;
  poiTargetName?:string; // Persistent nationwide harbour mission, assigned by the main simulation.
  explorerRole?: 'motorway'|'trunk'|'primary'|'secondary'|'tertiary'|'residential'|'rural'|'service'|'poi'|'completion'|'highway'|'urban'|'balanced'; // Older saves default to taxi.
  name: string;
  driver: string;
  position: Point;

  status: 'IDLE' | 'TO_PICKUP' | 'TO_DROPOFF' | 'REPOSITIONING' | 'EXPLORING' | 'RETURNING' | 'REFUELLING' | 'SERVICING' | 'PAUSED';

  path: Point[];
  edgeIds: string[];
  leg: number;
  distanceIntoLeg: number;

  pickup?: Point;
  dropoff?: Point;

  fare: number;
  /** Stable identity and surge rate for one-time passenger settlement. */
  activeJobId?:string;
  jobSurgeMultiplier?:number;
  /** Current passenger job's routed distance, excluding driving to pickup. */
  jobDistanceMeters?:number;
  /** Local/regional/intercity quoted distance class, retained until drop-off. */
  jobTripType?:'local'|'regional'|'intercity';
  jobPassengerType?:PassengerKind;
  jobPassengerCount?:number;
  jobPickupPlaceKind?:PassengerPlaceKind;
  jobPickupPlaceName?:string;
  jobPickupCreatedAt?:number;
  jobPickupDeadlineAt?:number;
  jobEstimatedPickupSeconds?:number;
  /** Original worker estimate, never posted as an actual expense. */
  jobEstimatedDirectCost?:number;
  /** Timed discovered route versus free-flow estimate at boarding. */
  jobTrafficDelaySeconds?:number;
  jobExpectedSatisfaction?:number;
  jobCustomerSatisfaction?:number;
  lastPassengerSatisfaction?:number;
  passengerSatisfactionTotal?:number;
  passengerSatisfactionRatedTrips?:number;
  /** Actual passenger-carrying distance travelled on the current job. */
  jobDrivenMeters?:number;
  /** Expected final payment including fleet/research modifiers (not yet paid). */
  jobFareTotal?:number;
  /** Empty repositioning follows real already-discovered roads; no fare is earned. */
  repositionTarget?:Point;
  /** Targeted geographic service cell when serving uncovered regions. */
  coverageRegionId?:string;
  lastRepositionAt?:number;
  /** Stop an empty repositioning journey at its NEXT real road junction. */
  repositionStopPending?:boolean;
  /** Finish the active segment before stopping an explorer for operations. */
  explorationStopPending?:boolean;
  completed: number;
  journeyEdges?: string[];
  // Last completed road approach, retained across separate assignments.
  lastRoadFrom?: string;
  lastRoadTo?: string;
  lastRoadId?: string;
  scoutingRuns?: number;
  // Persist the local road section across dispatches and page reloads.
  explorationSection?: string;
  explorationSectionCompleted?: number;
  explorationSectionTotal?: number;
  explorationMode?: 'local'|'frontier';
  discoveryMode?: 'balanced'|'highways'|'urban'|'rural';
  drivingPolicy?: 'economy'|'balanced'|'performance';
  serviceThreshold?: number;
  discoveredKm?: number;
  uniqueDiscoveredKm?: number;
  autoDepotService?: boolean;
  pauseAtHome?: boolean;
  shiftParked?: boolean;
  /** Parked specifically by the 12-hour driver roster or 30-minute break. */
  scheduledShiftParked?:boolean;
  scheduledBreakUntil?: number;
  scheduledBreakPending?: boolean;
  scheduledRestPending?: boolean;
  // Persistent rest planning state (timestamps are in simulated game time).
  restPreference?: 'automatic'|'parking'|'hotel'|'depot';
  drivingSinceRestGameMs?: number;
  drivingSinceHotelGameMs?: number;
  restStopId?: string;
  restStopName?: string;
  /** Actual POI target used for routing; only park on its nearby road entrance. */
  restStopPosition?:Point;
  restUntilGameMs?: number;
  restExpense?: number;
  recoveryPending?: boolean;
  /** Directed emergency repositioning: transit roads never become discovered. */
  recoveryTransitOnly?: boolean;
  depotId?: string;
  /** Simulated game timestamp of last safe at-depot driver handover. */
  lastDriverHandoverGameMs?:number;
  // Edges eligible for discovery on this assignment; transit edges are excluded.
  discoveryEdgeIds?: string[];
  /** Red roads traversed only as a legally verified escape from a one-way route. */
  escapeTransitEdgeIds?: string[];
  /** Worker explicitly rejected a disconnected or invalid legacy route. */
  routeInvalid?:boolean;
  /** Wall-clock retry deadline for pickup-to-dropoff routing; never cancels a fare. */
  pickupRouteRetryAt?:number;
  /** Throttle operational rerouting while the same illegal turn remains blocked. */
  blockedRouteRetryAt?:number;
  /** Keep a saved journey paused at its true position until its OSM edge arrives. */
  waitingForRoadData?:boolean;
  speedKph?: number;

  // Dealership vehicle information
  ownership?: 'owned' | 'leased';
  purchasePrice?:number;
  accumulatedDepreciation?:number;
  vehicleModel?: string;
  vehicleTrim?: string;
  vehicleOptionIds?: string[];
  vehiclePaintHex?: string;
  vehicleRevenueBonus?: number;
  vehicleYear?: number;
  vehicleFuel?: string;
  vehicleClass?: string;
  vehicleSeats?:number;
  vehicleCondition?: number;
  vehicleMileage?: number;
  operatingKm?: number;
  /** Phase 4 measured kilometres and simulated operating time; older saves default to zero. */
  passengerKm?:number;
  emptyKm?:number;
  pickupKm?:number;
  repositionKm?:number;
  onDutyGameSeconds?:number;
  serviceGameSeconds?:number;
  occupiedGameSeconds?:number;
  fuelExpense?: number;
  maintenanceExpense?: number;
  explorationExpense?: number;
  tripRevenue?: number;
  driverWages?: number;
  insuranceExpense?: number;
  serviceCount?: number;
  lastServiceKm?: number;
  fuelLitres?: number;
  energyRemaining?: number;
  energyPurchased?: number;
  refillDestination?: Point;
  refillAtDepot?: boolean;
  refillUntil?: number;
  refillRequested?: boolean;
  serviceUntil?: number;
  serviceDestination?: Point;

  // Vehicle delivery information
  deliveryStartedAt?: number;
  deliveryUntil?: number;
  deliveryPath?: Point[];
};
export type MissionRecord={pickup:string;dropoff:string};
export type DriverRecord={
 id:string;name:string;hiredAt:number;
 completedTrips?:number;distanceKm?:number;revenueGenerated?:number;wagesEarned?:number;
 /** Missing values keep the original automatic 12-hour/30-minute roster. */
 shiftStartHour?:number;
 shiftDurationHours?:number;
 shiftBreakAtHour?:number;
 /** Drivers only rotate automatically into idle vehicles at their home depot. */
 homeDepotId?:string;
 /** Preferred trip category for automatic passenger job matching. */
 tripPreference?:'flexible'|'local'|'regional'|'long-distance';
};
export const driverLevel=(trips:number)=>trips>=100?'Expert':trips>=30?'Experienced':trips>=10?'Developing':'Novice';
export const driverSkill=(trips:number)=>Math.min(5,1+Math.floor(Math.max(0,trips)/25));
export type LeaseContract={id:string;vehicleId:string;vehicleName:string;dailyPayment:number;remainingDays:number;termDays:number;accruedGameSeconds:number;totalPaid:number};
export type BusinessLoan={paymentsMade?:number;vehicleId?:string;purpose?:'business'|'vehicle';id:string;principal:number;balance:number;annualRate:number;termDays:number;remainingDays:number;dailyPayment:number;accruedGameSeconds:number;secured?:boolean;missedPayments?:number;totalMissedPayments?:number;collateralRecovered?:number;};
export type EconomyUpgrade='fuel'|'workshop'|'dispatch'|'training'|'depot-capacity';
export type FinanceCategories={fuel:number;maintenance:number;exploration:number;payroll:number;insurance:number;overhead:number;interest:number};
export type VehicleFinancePeriod={day:string;taxiId:string;name:string;revenue:number;expenses:number;km:number;trips:number;
 /** Optional because older saved finance records contain only totals. */
 passengerKm?:number;emptyKm?:number;pickupKm?:number;repositionKm?:number;
 onDutyGameSeconds?:number;serviceGameSeconds?:number;occupiedGameSeconds?:number;
 fuelCost?:number;maintenanceCost?:number;wageCost?:number;insuranceCost?:number;
};
export type FinancePeriod={day:string;revenue:number;expenses:number;trips:number;categories?:FinanceCategories};
export type BankEntry={id:string;time:number;description:string;amount:number;account:'operating'|'savings'|'reserve';type:'transfer'|'loan'|'repayment'|'purchase'|'equity'|'corporate'};
export type BankSettings={savings:number;reserve:number;autoSavePercent:number;minimumOperatingCash:number;lastAutoSaveDay?:string;entries:BankEntry[]};
export type DepotFinanceRecord={day:string;depotId:string;depotName:string;revenue:number;vehicleExpenses:number;facilityExpenses:number;allocatedOverhead:number;trips:number;km:number};
export type DepotUpgradeKind='workshop'|'charging'|'fuel'|'dispatch'|'capacity'|'explorer-parking';
export type DepotUpgradeState=Partial<Record<DepotUpgradeKind,number>>;
export type AccountingPeriod={month:string;grossRevenue:number;netRevenue:number;grossExpenses:number;netExpenses:number;vatCollected:number;vatInput:number;depreciation:number;corporateTax:number;vatPaid:number;corporateTaxPaid:number;closed:boolean};
export type AccountingSettings={corporateRate:number;vatRate:number;settlement:'monthly'|'scheduled';countryCode?:string;vatFrequencyMonths?:number;vatDueDay?:number;corporateDueMonth?:number;corporateDueDay?:number};
export type AccountingState={settings:AccountingSettings;periods:AccountingPeriod[];lastSettledMonth?:string;schemaVersion?:number;legacyTaxReviewRequired?:boolean;lastTaxPaymentDate?:string;taxPaymentHistory?:{date:string;period:string;kind:'vat'|'corporate';amount:number}[];taxesDisabled?:boolean;archivedTaxPeriods?:AccountingPeriod[];taxArchivedAt?:string};
export type EquityHolder={id:string;name:string;shares:number;votesPerShare:number;invested:number;dividendsReceived:number};
export type EquityEvent={id:string;gameTime:number;type:'investment'|'issue'|'dividend'|'buyback';holderId:string;holderName:string;amount:number;shares:number;valuation:number;note:string};
export type ValuationPoint={gameDay:string;value:number;confidence:number;founderPercent:number;equity:number};
export type EquityState={holders:EquityHolder[];events:EquityEvent[];valuationHistory:ValuationPoint[];lastValuationDay?:string;totalDividends:number;issuedCapital:number};
export type CorporateSubsidiary={id:string;name:string;city:string;createdDay:string;source:'acquired'|'founded';ownershipPercent:number;fleetCount:number;depotCount:number;drivers:number;cash:number;vehicleAssets:number;depotAssets:number;goodwill:number;externalDebt:number;revenuePerDay:number;expensesPerDay:number;retainedEarnings:number;taxPaid:number;accumulatedRevenue:number;accumulatedExpenses:number;lastSettledDay:string;active:boolean;parentId?:string;countryCode?:string;currencyCode?:string;localCash?:number;fxRateToEUR?:number;foreignTaxRate?:number;licensePaid?:boolean};
export type CorporateLoan={id:string;principal:number;balance:number;annualRate:number;dailyPayment:number;remainingDays:number;targetId:string};
export type CorporateEvent={id:string;gameTime:number;kind:'acquisition'|'formation'|'loan'|'repayment'|'transfer'|'merger'|'restructure'|'asset-transfer';subsidiaryId:string;description:string;parentCashDelta:number;subsidiaryCashDelta:number;amount:number};
export type CorporateState={subsidiaries:CorporateSubsidiary[];loans:CorporateLoan[];events:CorporateEvent[];lastProcessedDay?:string;totalAcquisitionSpend:number;totalInterest:number;totalRevenue:number;totalExpenses:number;totalTaxes:number};
export type FleetState={researchFerryPassengersTotal?:number;researchParkingHoursTotal?:number;researchHotelGuestsTotal?:number;researchServicesTotal?:number;researchConstructionTotal?:number;researchOtherRevenueTotal?:number;transportAnalytics?:import('./transportAnalytics').TransportAnalytics;financeJournal?:import('./financeJournal').FinanceJournal;autoDriverAssignment?:boolean;depotStarterExplorerGrants?:Record<string,boolean>;ferryRevenueByDay?:Record<string,number>;ferryOperatingCostByDay?:Record<string,number>;bankPartnerships?:import('./bankPartnerships').BankPartnership[];bankPartnershipPaid?:number;bankPartnershipPaidByDay?:Record<string,number>;bankPartnershipPaidByLenderByDay?:Record<string,Record<string,number>>;paidPassengerJobIds?:string[];creditDefaults?:number;creditMisses?:number;explorerExpansionApplied?:boolean;explorerExpansionVehiclesGranted?:boolean;corporate?:CorporateState;equity?:EquityState;accounting?:AccountingState;depotFinanceHistory?:DepotFinanceRecord[];depotUpgrades?:Record<string,DepotUpgradeState>;depotFacilityExpense?:number;financePaymentsMade?:number;leases?:LeaseContract[];leaseExpense?:number;bank?:BankSettings;wageMultiplier?:number;financeHistory?:FinancePeriod[];vehicleFinanceHistory?:VehicleFinancePeriod[];loans?:BusinessLoan[];upgrades?:EconomyUpgrade[];overheadExpense?:number;loanInterestExpense?:number;loanPrincipalPaid?:number;drivers?:DriverRecord[];taxis:Taxi[];revenue:number;completed:number;exploredEdgeIds?:string[];territoryEdgeIds?:string[];missionHistory?:MissionRecord[];fuelExpense?:number;maintenanceExpense?:number;distanceKm?:number;driverWages?:number;insuranceExpense?:number;serviceExpense?:number;explorationExpense?:number;transactions?:FinancialTransaction[]};
export type FinancialTransaction={id:string;time:number;taxiId?:string;description:string;amount:number};
export type RoadGraph={nodes:Map<string,Point>;edges:Map<string,{to:string;meters:number;id:string;speedKph:number;highway?:string;layer?:number;bridge?:boolean;tunnel?:boolean;level?:number;taxiOnly?:boolean}[]>;nodeKeys:string[];turnRestrictions?:Map<string,RoadTurnRestriction[]>};
const key=(p:Point)=>`${p[0].toFixed(6)},${p[1].toFixed(6)}`;
export const meters=(a:Point,b:Point)=>{const lat=(a[1]+b[1])*Math.PI/360;return Math.hypot((a[0]-b[0])*111320*Math.cos(lat),(a[1]-b[1])*111320)};
// Use imported posted speed limits with road-class fallbacks. Routed cruise
// estimates and actual taxi movement use the same regional congestion.
export function trafficFactor(speedKph:number,at=trafficGameTime(),point?:Point,roadId?:string):number{
 return regionalTrafficFactor(speedKph,at,point,roadId);
}
export function trafficTravelSeconds(metres:number,speedKph:number,at=trafficGameTime(),point?:Point,roadId?:string):number{
 return metres/(Math.max(5,speedKph)*trafficFactor(speedKph,at,point,roadId)/3.6);
}
export const GAME_SPEED = 1;
export function roadSpeedKph(properties:Record<string,unknown>):number {
 return parsePostedSpeedKph(properties.maxspeed??properties.speedKph??properties.speed)??hardcodedRoadSpeedKph(properties.highway??properties.roadType??properties.type);
}
export async function loadRoadGraph():Promise<RoadGraph>{
 const response=await fetch(`${import.meta.env.BASE_URL}data/roads/preview.geojson`);
 if(!response.ok)throw Error('Road preview not found. Run the offline road extraction first.');
 const json=await response.json() as {features:Array<{properties?:Record<string,unknown>;geometry:{type:string;coordinates:unknown}}>};
 const nodes=new Map<string,Point>();
 const edges=new Map<string,{to:string;meters:number;id:string;speedKph:number}[]>();
 let i=0;
 for(const f of json.features){
  if(f.geometry?.type!=='LineString')continue;
  const coords=f.geometry.coordinates as Point[];
  const props=f.properties??{};
  const id=String(props.segmentId??`edge-${i++}`);
  const oneway=String(props.oneway??'no');
  const speedKph=roadSpeedKph(props);
  const forwardSpeed=parsePostedSpeedKph(props['maxspeed:forward'])??speedKph;
  const backwardSpeed=parsePostedSpeedKph(props['maxspeed:backward'])??speedKph;
  for(let j=1;j<coords.length;j++){
   const a=coords[j-1],b=coords[j];
   if(!Array.isArray(a)||!Array.isArray(b))continue;
   const ak=key(a),bk=key(b),length=meters(a,b);
   if(length<0.01)continue;
   nodes.set(ak,a);nodes.set(bk,b);
   const add=(from:string,to:string,limit:number)=>{
    if(!edges.has(from))edges.set(from,[]);
    edges.get(from)!.push({to,meters:length,id,speedKph:limit});
   };
   if(oneway!=='-1')add(ak,bk,forwardSpeed);
   if(oneway!=='yes'&&oneway!=='1'&&oneway!=='true')add(bk,ak,backwardSpeed);
  }
 }
 return{nodes,edges,nodeKeys:[...nodes.keys()]};
}
// Spatial lookup for road nodes. Cache per graph and append new nodes when the
// road manager extends an existing graph. WeakMap allows old graphs to be GC'd.
const NEAREST_CELL_DEGREES = 0.005;
type NearestIndex = {cells: Map<number, Map<number, string[]>>; count: number; minLat: number; maxLat: number};
const nearestIndexes = new WeakMap<RoadGraph, NearestIndex>();
function roadNodeIndex(graph: RoadGraph): NearestIndex {
 let index = nearestIndexes.get(graph);
 if (!index || index.count > graph.nodeKeys.length) {
  index = {cells: new Map(), count: 0, minLat: Infinity, maxLat: -Infinity};
  nearestIndexes.set(graph, index);
 }
 for (let i = index.count; i < graph.nodeKeys.length; i++) {
  const k = graph.nodeKeys[i];
  const p = graph.nodes.get(k);
  if (!p) continue;
  const x = Math.floor(p[0] / NEAREST_CELL_DEGREES);
  const y = Math.floor(p[1] / NEAREST_CELL_DEGREES);
  let column = index.cells.get(x);
  if (!column) {column = new Map(); index.cells.set(x, column);}
  let cell = column.get(y);
  if (!cell) {cell = []; column.set(y, cell);}
  cell.push(k);
  index.minLat = Math.min(index.minLat, p[1]);
  index.maxLat = Math.max(index.maxLat, p[1]);
 }
 index.count = graph.nodeKeys.length;
 return index;
}
export function nearest(graph: RoadGraph, point: Point): string {
 if (!graph.nodeKeys.length) return '';
 const index = roadNodeIndex(graph);
 const size = NEAREST_CELL_DEGREES;
 const cx = Math.floor(point[0] / size), cy = Math.floor(point[1] / size);
 let best = '', distance = Infinity;
 const visit = (x: number, y: number) => {
  const cell = index.cells.get(x)?.get(y);
  if (!cell) return;
  for (const k of cell) {
   const p = graph.nodes.get(k);
   if (!p) continue;
   const d = meters(p, point);
   if (d < distance) {distance = d; best = k;}
  }
 };
 // Examine square rings. Stop only when the nearest point outside the square
 // cannot beat the current best. The latitude factor is conservative for all
 // nodes in the graph, so the original nearest-node semantics are preserved.
 const minCos = Math.max(0.001, Math.cos(Math.max(
  Math.abs((point[1] + index.minLat) * Math.PI / 360),
  Math.abs((point[1] + index.maxLat) * Math.PI / 360)
 )));
 for (let ring = 0; ; ring++) {
  if (ring === 0) visit(cx, cy);
  else {
   for (let x = cx - ring; x <= cx + ring; x++) {
    visit(x, cy - ring);
    visit(x, cy + ring);
   }
   for (let y = cy - ring + 1; y < cy + ring; y++) {
    visit(cx - ring, y);
    visit(cx + ring, y);
   }
  }
  if (best) {
   const west = (point[0] - (cx - ring) * size) * 111320 * minCos;
   const east = ((cx + ring + 1) * size - point[0]) * 111320 * minCos;
   const south = (point[1] - (cy - ring) * size) * 111320;
   const north = ((cy + ring + 1) * size - point[1]) * 111320;
   if (Math.min(west, east, south, north) > distance) return best;
  }
  // The index is finite; this guard handles queries far outside the network.
  if (ring > 100000) return best;
 }
}
/** Candidate nodes near a POI. At bridges and tunnels different OSM nodes
 * can have identical XY coordinates; shortest geographic distance alone
 * cannot identify a legally reachable destination.
 */
export function nearbyRoadNodes(graph:RoadGraph,point:Point,maxMeters=35,limit=8):string[]{
 const index=roadNodeIndex(graph);
 const cx=Math.floor(point[0]/NEAREST_CELL_DEGREES),cy=Math.floor(point[1]/NEAREST_CELL_DEGREES);
 const dy=maxMeters/111320;
 const dx=dy/Math.max(.1,Math.cos(point[1]*Math.PI/180));
 const rx=Math.max(1,Math.ceil(dx/NEAREST_CELL_DEGREES));
 const ry=Math.max(1,Math.ceil(dy/NEAREST_CELL_DEGREES));
 const candidates:{id:string;distance:number}[]=[];
 for(let x=cx-rx;x<=cx+rx;x++)for(let y=cy-ry;y<=cy+ry;y++)
  for(const id of index.cells.get(x)?.get(y)??[]){
   const p=graph.nodes.get(id);
   if(!p)continue;
   const distance=meters(p,point);
   if(distance<=maxMeters)candidates.push({id,distance});
  }
 candidates.sort((a,b)=>a.distance-b.distance||a.id.localeCompare(b.id));
 return candidates.slice(0,limit).map(c=>c.id);
}
// Turn-aware Dijkstra: the state includes the incoming road node. A shortest
// path to an intersection must not erase another valid approach direction.
function turnAwareRoute(graph:RoadGraph,from:string,to:string,allowed?:Set<string>,timed=false,incoming='',allowTaxiOnly=true,maxVisits=150000,heuristic=false,taxiMode=allowTaxiOnly):{path:Point[];edgeIds:string[];length:number}|null{
 if(!graph.nodes.has(from)||!graph.nodes.has(to))return null;
 if(from===to)return{path:[graph.nodes.get(from)!],edgeIds:[],length:0};
 type State={node:string;incoming:string;cost:number;parent:number;edgeId:string;priority:number};
 // A* is reserved for rare regional/intercity searches. A straight-line
 // estimate at 200 km/h is an admissible lower bound on travel time.
 const destination=graph.nodes.get(to)!;
 const estimate=(node:string)=>heuristic&&timed?
  meters(graph.nodes.get(node)!,destination)/(200/3.6):0;
 const states:State[]=[{node:from,incoming,cost:0,parent:-1,edgeId:'',priority:estimate(from)}];
 const turnKey=(node:string,previous:string,edgeId:string)=>JSON.stringify(graph.turnRestrictions?.has(node)?[node,previous,edgeId]:[node,previous]);
 const best=new Map<string,number>([[turnKey(from,incoming,''),0]]);
 const heap:number[]=[0];
 const push=(id:number)=>{heap.push(id);let i=heap.length-1;while(i>0){const p=(i-1)>>1;if(states[heap[p]].priority<=states[id].priority)break;heap[i]=heap[p];i=p;}heap[i]=id;};
 const pop=():number|undefined=>{if(!heap.length)return undefined;const first=heap[0],last=heap.pop()!;if(heap.length){let i=0;while(2*i+1<heap.length){let c=2*i+1;if(c+1<heap.length&&states[heap[c+1]].priority<states[heap[c]].priority)c++;if(states[heap[c]].priority>=states[last].priority)break;heap[i]=heap[c];i=c;}heap[i]=last;}return first;};
 let finish=-1,visits=0;
 while(heap.length&&visits++<maxVisits){
  const id=pop()!,state=states[id];
  if(state.cost!==(best.get(turnKey(state.node,state.incoming,state.edgeId))??Infinity))continue;
  if(state.node===to){finish=id;break;}
  const links=graph.edges.get(state.node)??[];
  // A U-turn is legal only when no alternative permitted outgoing road exists.

  for(const edge of links){
   // Taxi-only roads are legal transit corridors, not discovered stops.
   if(allowed&&!allowed.has(edge.id)&&!(allowTaxiOnly&&edge.taxiOnly))continue;
   if(edge.taxiOnly&&!allowTaxiOnly)continue;
   if(state.incoming&&forbiddenRoadTurn(graph,state.incoming,state.node,edge.to,allowed,allowTaxiOnly,edge.id,state.edgeId||undefined,taxiMode))continue;
   const cost=state.cost+(timed?trafficTravelSeconds(edge.meters,edge.speedKph,trafficGameTime(),graph.nodes.get(state.node),edge.id):edge.meters);
   const k=turnKey(edge.to,state.node,edge.id);
   if(cost>=(best.get(k)??Infinity))continue;
   best.set(k,cost);const next=states.length;
   states.push({node:edge.to,incoming:state.node,cost,parent:id,edgeId:edge.id,priority:cost+estimate(edge.to)});push(next);
  }
 }
 if(finish<0)return null;
 const keys:string[]=[],ids:string[]=[];
 for(let id=finish;id>=0;id=states[id].parent){keys.push(states[id].node);if(states[id].parent>=0)ids.push(states[id].edgeId);}
 keys.reverse();ids.reverse();
 return{path:keys.map(k=>graph.nodes.get(k)!),edgeIds:ids,length:states[finish].cost};
}
export function route(graph:RoadGraph,from:string,to:string,incoming='',allowTaxiOnly=true){return turnAwareRoute(graph,from,to,undefined,false,incoming,allowTaxiOnly);}
/** Time-weighted directed pickup routing; no new roads are discovered. */
export function routeTraffic(graph:RoadGraph,from:string,to:string,incoming='',allowTaxiOnly=true,maxVisits=150000){
 return turnAwareRoute(graph,from,to,undefined,true,incoming,allowTaxiOnly,maxVisits,maxVisits<150000);
}

/** Reroute from the exact directed OSM segment being driven, NOT from the
 * geographically nearest intersection (which can be an upper/lower road).
 * The first leg finishes the current segment in its legal direction.
 * No edge, ramp or node is invented.
 */
export type DirectedRoadAnchor={
 edgeId:string;fromNode:string;toNode:string;position:Point;
};
/** Resolve an actual directed road from the OSM edge ID and its path
 * geometry. Older synthetic/coordinate-keyed graphs use nearby endpoints. */
export function directedRoadLeg(graph:RoadGraph,edgeId:string,start:Point,end:Point):DirectedRoadAnchor|undefined{
 const parts=edgeId.split(':');
 const candidateIds=new Set<string>();
 if(parts.length>=3){
  for(const id of parts.slice(-2))if(graph.nodes.has(id))candidateIds.add(id);
 }
 if(!candidateIds.size){
  for(const id of nearbyRoadNodes(graph,start,4,12))candidateIds.add(id);
  for(const id of nearbyRoadNodes(graph,end,4,12))candidateIds.add(id);
 }
 let best:DirectedRoadAnchor|undefined,bestScore=Infinity;
 for(const fromNode of candidateIds){
  const a=graph.nodes.get(fromNode);if(!a)continue;
  for(const e of graph.edges.get(fromNode)??[]){
   if(e.id!==edgeId||e.meters<=0)continue;
   const b=graph.nodes.get(e.to);if(!b||meters(b,end)>3)continue;
   const scale=Math.cos(b[1]*Math.PI/180);
   const dot=(end[0]-start[0])*(b[0]-a[0])*scale*scale+(end[1]-start[1])*(b[1]-a[1]);
   if(dot<=0||segmentOffsetMeters(start,a,b)>3)continue;
   const score=meters(b,end)+segmentOffsetMeters(start,a,b);
   if(score<bestScore){bestScore=score;best={edgeId,fromNode,toNode:e.to,position:end};}
  }
 }
 return best;
}

/** Preserve the route's incoming direction at a new mission or a projected
 * successor endpoint. Recover old saved coordinate keys without treating
 * two geometrically crossing OSM levels as a real junction. */
export function vehicleRoadApproach(
 graph:RoadGraph,vehicle:Pick<Taxi,'position'|'path'|'edgeIds'|'leg'|'distanceIntoLeg'|'lastRoadFrom'|'lastRoadTo'|'lastRoadId'>,
 at:Point=vehicle.position,routeEnd=false,
):DirectedRoadAnchor|undefined{
 const active=routeEnd?vehicle.edgeIds.length-1:vehicle.leg;
 if(active>=0&&active<vehicle.edgeIds.length&&vehicle.path[active]&&vehicle.path[active+1]&&
  (routeEnd||vehicle.distanceIntoLeg>0.01)){
  const a=directedRoadLeg(graph,vehicle.edgeIds[active],vehicle.path[active],vehicle.path[active+1]);
  if(a)return {...a,position:at};
 }
 const previous=routeEnd?vehicle.edgeIds.length-1:vehicle.leg-1;
 if(previous>=0&&vehicle.path[previous]&&vehicle.path[previous+1]){
  const a=directedRoadLeg(graph,vehicle.edgeIds[previous],vehicle.path[previous],vehicle.path[previous+1]);
  if(a&&meters(graph.nodes.get(a.toNode)!,at)<=3)return {...a,position:at};
 }
 const from=vehicle.lastRoadFrom,to=vehicle.lastRoadTo;
 if(!from||!to)return undefined;
 if(graph.nodes.has(from)&&graph.nodes.has(to)&&meters(graph.nodes.get(to)!,at)<=3){
  const edge=(graph.edges.get(from)??[]).find(e=>e.to===to&&(!vehicle.lastRoadId||e.id===vehicle.lastRoadId));
  if(edge)return {edgeId:edge.id,fromNode:from,toNode:to,position:at};
 }
 // Saves from earlier releases stored longitude/latitude keys instead of
 // OSM IDs. Match a real incoming edge using both coordinates.
 const decode=(value:string):Point|undefined=>{
  const parts=value.split(',').map(Number);
  return parts.length===2&&parts.every(Number.isFinite)?[parts[0],parts[1]]:undefined;
 };
 const a=decode(from),b=decode(to);
 if(!a||!b||meters(b,at)>3)return undefined;
 for(const id of nearbyRoadNodes(graph,a,3,12)){
  for(const edge of graph.edges.get(id)??[]){
   const end=graph.nodes.get(edge.to);
   if(end&&meters(end,b)<=3&&(!vehicle.lastRoadId||edge.id===vehicle.lastRoadId))
    return {edgeId:edge.id,fromNode:id,toNode:edge.to,position:at};
  }
 }
 return undefined;
}
export type AnchoredRouteResult={
 path:Point[]|null;edgeIds:string[]|null;
 reason:'ok'|'active-edge-missing'|'active-edge-not-directed'|'position-off-edge'|'target-unloaded'|'no-directed-path';
};
function segmentOffsetMeters(point:Point,a:Point,b:Point):number{
 const scale=Math.cos(((a[1]+b[1])/2)*Math.PI/180);
 const dx=(b[0]-a[0])*scale,dy=b[1]-a[1];
 const t=Math.max(0,Math.min(1,((point[0]-a[0])*scale*dx+(point[1]-a[1])*dy)/
  (dx*dx+dy*dy||1)));
 return meters(point,[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);
}
export function routeFromDirectedRoad(
 graph:RoadGraph,anchor:DirectedRoadAnchor,targetNode:string,discovered?:Set<string>,allowTaxiOnly=true,
):AnchoredRouteResult{
 const a=graph.nodes.get(anchor.fromNode),b=graph.nodes.get(anchor.toNode);
 if(!a||!b)return{path:null,edgeIds:null,reason:'active-edge-missing'};
 const edges=graph.edges.get(anchor.fromNode)??[];
 const matching=edges.find(edge=>edge.id===anchor.edgeId&&edge.to===anchor.toNode);
 if(!matching||matching.taxiOnly&&!allowTaxiOnly)return{path:null,edgeIds:null,reason:'active-edge-not-directed'};
 if(!graph.nodes.has(targetNode))return{path:null,edgeIds:null,reason:'target-unloaded'};
 if(!anchor.position.every(Number.isFinite)||segmentOffsetMeters(anchor.position,a,b)>12)
  return{path:null,edgeIds:null,reason:'position-off-edge'};
 // A passenger already on a discovered directed edge can finish that edge;
 // never create a short private connector to a visually overlapping street.
 if(discovered&&!discovered.has(anchor.edgeId)&&!matching.taxiOnly)
  return{path:null,edgeIds:null,reason:'no-directed-path'};
 const remaining=meters(anchor.position,b);
 const onward=discovered
  ?routeDiscovered(graph,anchor.toNode,targetNode,discovered,anchor.fromNode,allowTaxiOnly)
  :route(graph,anchor.toNode,targetNode,anchor.fromNode,allowTaxiOnly);
 if(!onward)return{path:null,edgeIds:null,reason:'no-directed-path'};
 const path=remaining>0.5?[anchor.position,...onward.path]:onward.path;
 const edgeIds=remaining>0.5?[anchor.edgeId,...onward.edgeIds]:onward.edgeIds;
 if(path.length<2||edgeIds.length!==path.length-1)
  return{path:null,edgeIds:null,reason:'no-directed-path'};
 return{path,edgeIds,reason:'ok'};
}


// Single turn-aware Dijkstra for multiple destinations. Stops when the cheapest
// reachable target is settled; never substitutes straight-line proximity for
// actual road distance. A target's off-road connection is part of its cost.
export function routeToNearestTarget(
 graph:RoadGraph,from:string,targets:{node:string;offsetMeters:number}[],incoming='',maxVisits=150000,diagnostics?:{reason?:'invalid-start'|'no-valid-targets'|'search-budget'|'unreachable'|'success';visits?:number},allowTaxiOnly=true
):{targetIndex:number;path:Point[];edgeIds:string[];roadMeters:number;totalMeters:number}|null{
 if(!graph.nodes.has(from)||!targets.length){if(diagnostics)diagnostics.reason='invalid-start';return null;}
 const atNode=new Map<string,{index:number;offset:number}[]>();
 for(let i=0;i<targets.length;i++){
  const target=targets[i];
  if(!graph.nodes.has(target.node))continue;
  const items=atNode.get(target.node)??[];
  items.push({index:i,offset:target.offsetMeters});
  atNode.set(target.node,items);
 }
 if(!atNode.size){if(diagnostics)diagnostics.reason='no-valid-targets';return null;}
 type State={node:string;incoming:string;cost:number;parent:number;edgeId:string};
 const states:State[]=[{node:from,incoming,cost:0,parent:-1,edgeId:''}];
 const turnKey=(node:string,previous:string,edgeId:string)=>JSON.stringify(graph.turnRestrictions?.has(node)?[node,previous,edgeId]:[node,previous]);
 const best=new Map<string,number>([[turnKey(from,incoming,''),0]]);
 const heap:number[]=[0];
 const push=(id:number)=>{heap.push(id);let i=heap.length-1;while(i>0){const p=(i-1)>>1;if(states[heap[p]].cost<=states[id].cost)break;heap[i]=heap[p];i=p;}heap[i]=id;};
 const pop=():number|undefined=>{if(!heap.length)return undefined;const first=heap[0],last=heap.pop()!;if(heap.length){let i=0;while(2*i+1<heap.length){let c=2*i+1;if(c+1<heap.length&&states[heap[c+1]].cost<states[heap[c]].cost)c++;if(states[heap[c]].cost>=states[last].cost)break;heap[i]=heap[c];i=c;}heap[i]=last;}return first;};
 let finish=-1,selected=-1,selectedCost=Infinity,visits=0;
 while(heap.length&&visits++<maxVisits){
  const id=pop()!,state=states[id];
  if(state.cost!==(best.get(turnKey(state.node,state.incoming,state.edgeId))??Infinity))continue;
  if(state.cost>selectedCost)break;
  for(const target of atNode.get(state.node)??[]){
   const total=state.cost+target.offset;
   if(total<selectedCost||(total===selectedCost&&target.index<selected)){
    selectedCost=total;selected=target.index;finish=id;
   }
  }
  for(const edge of graph.edges.get(state.node)??[]){
   if(edge.taxiOnly&&!allowTaxiOnly)continue;
   if(state.incoming&&forbiddenRoadTurn(graph,state.incoming,state.node,edge.to,undefined,allowTaxiOnly,edge.id,state.edgeId||undefined))continue;
   const cost=state.cost+edge.meters;
   if(cost>selectedCost)continue;
   const k=turnKey(edge.to,state.node,edge.id);
   if(cost>=(best.get(k)??Infinity))continue;
   best.set(k,cost);
   const next=states.length;
   states.push({node:edge.to,incoming:state.node,cost,parent:id,edgeId:edge.id});push(next);
  }
 }
 if(diagnostics){diagnostics.visits=visits;diagnostics.reason=finish>=0?'success':heap.length?'search-budget':'unreachable';}
 if(finish<0)return null;
 const keys:string[]=[],edgeIds:string[]=[];
 for(let id=finish;id>=0;id=states[id].parent){
  keys.push(states[id].node);
  if(states[id].parent>=0)edgeIds.push(states[id].edgeId);
 }
 keys.reverse();edgeIds.reverse();
 return{targetIndex:selected,path:keys.map(k=>graph.nodes.get(k)!),edgeIds,roadMeters:states[finish].cost,totalMeters:selectedCost};
}

export const fleetKey=(id:string)=>`travelempire.fleet.v0.8.${id}`;
export function loadFleet(id:string):FleetState{try{const saved=JSON.parse(localStorage.getItem(fleetKey(id))??'null') as FleetState|null;if(saved&&Array.isArray(saved.taxis)){
  // Migrate legacy saves without changing any existing taxi assignment.
  const names=new Set<string>();for(const taxi of saved.taxis)if(taxi.driver?.trim())names.add(taxi.driver.trim());
  const roster=saved.drivers??[];for(const name of names)if(!roster.some(d=>d.name.toLowerCase()===name.toLowerCase()))roster.push({id:crypto.randomUUID(),name,hiredAt:Date.now()});
  // PR A saved Black Explorers as 'explorer'; migrate only those vehicles.
  const taxis=saved.taxis.filter(t=>t.kind!=='surveyor'&&t.vehicleModel!=='Black Explorer'&&t.name!=='Black Explorer');
  return {...saved,taxis,drivers:roster};
 }}catch{/* ignore invalid save */}return{taxis:[],revenue:0,completed:0,exploredEdgeIds:[]};}
export function saveFleet(id:string,fleet:FleetState){localStorage.setItem(fleetKey(id),JSON.stringify({...fleet,taxis:fleet.taxis.filter(t=>t.kind!=='surveyor'&&t.vehicleModel!=='Black Explorer'&&t.name!=='Black Explorer')}));}
export const TAXI_COST=18000,DRIVER_COST=1200;
export function purchaseTaxi(company:Company,fleet:FleetState,graph:RoadGraph,driver:string):{company:Company;fleet:FleetState}{if(company.cash<TAXI_COST+DRIVER_COST)throw Error('Insufficient company funds.');if(!driver.trim())throw Error('Enter a driver name.');const start=nearest(graph,[company.headquarters.lng,company.headquarters.lat]);if(!start)throw Error('No roads available near headquarters.');const taxi:Taxi={id:crypto.randomUUID(),name:`Taxi ${fleet.taxis.length+1}`,driver:driver.trim(),position:graph.nodes.get(start)!,status:'IDLE',path:[],edgeIds:[],leg:0,distanceIntoLeg:0,fare:0,completed:0};return{company:{...company,cash:company.cash-TAXI_COST-DRIVER_COST},fleet:{...fleet,taxis:[...fleet.taxis,taxi]}};}
// Passenger stops must be in the 500 m headquarters seed or on a discovered road.
// This predicate is shared by pickup and drop-off selection; coordinates are road nodes
// already, so no later snap can move a stop outside the eligible network.
export function exploredRoadNodes(graph:RoadGraph, explored:Set<string>, hq:Point):string[]{
 const eligible=new Set<string>();
 for(const k of graph.nodeKeys){if(meters(graph.nodes.get(k)!,hq)<=500)eligible.add(k);}
 for(const [from,links] of graph.edges){for(const e of links){if(explored.has(e.id)){eligible.add(from);eligible.add(e.to);}}}
 return [...eligible];
}

// Explorer targets are *inside* undiscovered road networks, not passenger stops
// on the already explored boundary. Follow outward, connected, unvisited roads.
export function explorationFrontierNodes(graph:RoadGraph,explored:Set<string>,hq:Point):string[]{
 const eligible=new Set(exploredRoadNodes(graph,explored,hq));
 const frontier=new Set<string>();
 const visited=new Set<string>();
 const queue:Array<{node:string;distance:number}>=[];
 for(const from of eligible){
  for(const edge of graph.edges.get(from)??[]){
   if(!explored.has(edge.id)&&edge.meters<=750&&!eligible.has(edge.to)&&!visited.has(edge.to)){
    visited.add(edge.to);
    queue.push({node:edge.to,distance:edge.meters});
   }
  }
 }
 // Continue past the boundary so explorers spend time discovering NEW roads,
 // rather than driving only to the next node beside the existing fog edge.
 let cursor=0;
 while(cursor<queue.length&&cursor<12000){
  const current=queue[cursor++];
  if(current.distance>=450)frontier.add(current.node);
  if(current.distance>=2500)continue;
  for(const edge of graph.edges.get(current.node)??[]){
   if(explored.has(edge.id)||edge.meters>750||eligible.has(edge.to)||visited.has(edge.to))continue;
   const distance=current.distance+edge.meters;
   if(distance>3000)continue;
   visited.add(edge.to);
   queue.push({node:edge.to,distance});
  }
 }
 // Very short isolated streets must still be explorable.
 if(!frontier.size)for(const item of queue)frontier.add(item.node);
 return [...frontier];
}

// WorldFront-inspired generation: sample random geographic coordinates near
// the taxi, snap them to valid road nodes, and validate both road routes.
// Do not use fixed location lists, distance bands, or historical weights.
export function dispatch(taxi:Taxi,graph:RoadGraph,explored:Set<string>,hq:Point,_history:MissionRecord[]=[]):Taxi{
 if(taxi.status!=='IDLE'||graph.nodeKeys.length<2)return taxi;
 const from=nearest(graph,taxi.position);
 const eligible=exploredRoadNodes(graph,explored,hq);
 if(!eligible.length)return taxi;
 const pickupPoints=eligible.filter(k=>meters(graph.nodes.get(k)!,taxi.position)<=3500);
 if(!pickupPoints.length)return taxi;
 // Passenger destinations must never be on the unexplored frontier.
 const destinations=eligible;
 const pointNear=(origin:Point,radius:number):Point=>{
  const distance=radius*Math.sqrt(Math.random());
  const angle=Math.random()*2*Math.PI;
  const lat=origin[1]+Math.sin(angle)*distance/111320;
  const lon=origin[0]+Math.cos(angle)*distance/(111320*Math.max(0.1,Math.cos(origin[1]*Math.PI/180)));
  return [lon,lat];
 };
 // Snap a random geographical location to a road node. Sampling uniformly
 // across area, rather than from the road-node list, reduces dense-road bias.
 const snap=(sample:Point,keys:string[],maxSnap:number):string|undefined=>{
  let best:string|undefined;let distance=maxSnap;
  for(const k of keys){
   const d=meters(graph.nodes.get(k)!,sample);
   if(d<distance){distance=d;best=k;}
  }
  return best;
 };
 for(let attempt=0;attempt<100;attempt++){
  const pickupKey=snap(pointNear(taxi.position,3500),pickupPoints,600);
  if(!pickupKey)continue;
  const pickupPoint=graph.nodes.get(pickupKey)!;
  const pickup=route(graph,from,pickupKey);
  if(!pickup||pickup.length>4500||pickup.length<50)continue;
  // Pick a random destination direction and radius; the current local road
  // graph limits maximum distance until region packages are integrated.
  const dropKey=snap(pointNear(pickupPoint,3000),destinations,600);
  if(!dropKey||dropKey===pickupKey)continue;
  const drop=route(graph,pickupKey,dropKey);
  if(!drop||drop.length<120||drop.length>3500)continue;
  return {...taxi,status:'TO_PICKUP',path:pickup.path,edgeIds:pickup.edgeIds,
   journeyEdges:[],leg:0,distanceIntoLeg:0,pickup:pickupPoint,
   dropoff:graph.nodes.get(dropKey),fare:Math.round((4+drop.length/1000*1.8)*100)/100};
 }
 return taxi;
}

// A shared pool of passenger requests, independent of the number of idle taxis.
export type PassengerRequest={id:string;pickup:Point;dropoff:Point;fare:number;fareMultiplier?:number;createdAt:number;expiresAt:number;originDepotId?:string;tripType?:'local'|'regional'|'intercity';tripDistanceMeters?:number;tripTravelSeconds?:number;passengerType?:PassengerKind;partySize?:number;luggageCount?:number;minimumClass?:'Premium';pickupPlaceKind?:PassengerPlaceKind;pickupPlaceName?:string;pickupDeadlineAt?:number;quotedGameAt?:number};
/** Discovered timed routes return time in seconds, not distance in metres. */
export function passengerRouteMetres(path:readonly Point[]):number{
 let total=0;
 for(let i=1;i<path.length;i++)total+=meters(path[i-1],path[i]);
 return total;
}
export const passengerPairKey=(pickup:Point,dropoff:Point)=>key(pickup)+'>'+key(dropoff);
/** The actual passenger route is authoritative, not an outdated quote. */
export function pricedPassengerFare(distanceMeters:number,surgeMultiplier=1):number{
 return fareForDistance(distanceMeters,Math.max(1,Math.min(1.5,surgeMultiplier)));
}
// A passenger stop is valid only at a node touching an Explorer-discovered edge.
export function passengerRoadNodes(graph:RoadGraph,discovered:Set<string>):Set<string>{
 const eligible=new Set<string>();
 for(const [from,links] of graph.edges)for(const edge of links)if(discovered.has(edge.id)&&!edge.taxiOnly){
  eligible.add(from);eligible.add(edge.to);
 }
 return eligible;
}
/** Local demand never runs an unbounded origin × destination fallback.
 * Spend a small, explicit route budget across varied discovered origins.
 * A failed attempt can be retried on the next demand interval as roads grow. */
export type LocalPassengerSearchStats={routeChecks:number;excludedPairs:number;candidatePairs:number;budgetExhausted:boolean};
export type LocalPassengerSearchOptions={
 preferredDropoffStops?:readonly string[];
 maxRouteAttempts?:number;maxVisitsPerRoute?:number;
 stats?:LocalPassengerSearchStats;random?:()=>number;
};
export function createPassengerRequest(graph:RoadGraph,explored:Set<string>,_hq:Point,now=Date.now(),fareMultiplier=1,eligibleStops?:Set<string>,recentPairs:ReadonlySet<string>=new Set(),preferredPickupStops:readonly string[]=[],options:LocalPassengerSearchOptions={}):PassengerRequest|null{
 const stats=options.stats??{routeChecks:0,excludedPairs:0,candidatePairs:0,budgetExhausted:false};
 const random=options.random??Math.random;
 const maxChecks=Math.max(1,Math.min(40,Math.floor(options.maxRouteAttempts??24)));
 const visitLimit=Math.max(100,Math.min(30000,Math.floor(options.maxVisitsPerRoute??12000)));
 const initialChecks=stats.routeChecks;
 const all=eligibleStops??passengerRoadNodes(graph,explored);
 if(all.size<2)return null;
 // Reservoir sample without duplicates to bound large legacy callers. Worker
 // callers already pass a geographic pool of at most 1,600 real nodes.
 const eligible:string[]=[];let seen=0;
 for(const id of all){
  if(!graph.nodes.has(id))continue;
  seen++;if(eligible.length<3000)eligible.push(id);
  else{const index=Math.floor(random()*seen);if(index<eligible.length)eligible[index]=id;}
 }
 if(eligible.length<2)return null;
 const shuffle=(ids:readonly string[])=>{
  const result=[...ids];
  for(let i=result.length-1;i>0;i--){const j=Math.min(i,Math.floor(random()*(i+1)));[result[i],result[j]]=[result[j],result[i]];}
  return result;
 };
 const underNetwork=(id:string)=>all.has(id)&&graph.nodes.has(id);
 // A pickup requires a legal directed discovered departure. Incoming-only
 // one-way tips may be drop-offs, but never start an impossible journey.
 const canDepart=(id:string)=>(graph.edges.get(id)??[]).some(e=>explored.has(e.id)&&!e.taxiOnly&&e.meters>0);
 const preferred=shuffle([...new Set(preferredPickupStops.filter(id=>underNetwork(id)&&canDepart(id)))]).slice(0,8);
 const preferredSet=new Set(preferred);
 const fallback=shuffle(eligible.filter(id=>!preferredSet.has(id)&&canDepart(id)));
 const origins=[...preferred,...fallback].slice(0,Math.min(16,maxChecks));
 const dropoffs=shuffle([...new Set((options.preferredDropoffStops??[]).filter(underNetwork))]);
 const destinationIds=[...new Set([...dropoffs,...shuffle(eligible)])];
 const candidates=origins.map(from=>{
  const origin=graph.nodes.get(from)!;
  // Prefer a real destination hotspot if available, then vary distance.
  // Never aim at its raw POI coordinate or create a missing connector.
  const possible=destinationIds.filter(to=>{
   if(from===to)return false;
   const point=graph.nodes.get(to)!;
   const distance=meters(origin,point);
   if(distance<350||distance>9500)return false;
   stats.candidatePairs++;
   if(recentPairs.has(passengerPairKey(origin,point))){stats.excludedPairs++;return false;}
   return true;
  });
  return {from,origin,possible};
 });
 // Fair rounds across origins prevent one disconnected island or one-way
 // hotspot from consuming the entire bounded routing budget.
 for(let round=0;round<maxChecks;round++){
  let any=false;
  for(const candidate of candidates){
   const to=candidate.possible[round];if(!to)continue;
   any=true;
   if(stats.routeChecks-initialChecks>=maxChecks){stats.budgetExhausted=true;return null;}
   stats.routeChecks++;
   // Validate against the same discovered-road policy as the existing
   // paid passenger journey, preserving turns and one-way restrictions.
   const trip=routeDiscovered(graph,candidate.from,to,explored,'',false,visitLimit,true);
   if(!trip)continue;
   const distance=passengerRouteMetres(trip.path);
   if(distance<500||distance>10000)continue;
   return{id:crypto.randomUUID(),pickup:candidate.origin,dropoff:graph.nodes.get(to)!,fare:pricedPassengerFare(distance,fareMultiplier),fareMultiplier,tripType:'local',tripDistanceMeters:distance,tripTravelSeconds:trip.length,createdAt:now,expiresAt:now+120000};
  }
  if(!any)break;
 }
 return null;
}
export function routeDiscovered(graph:RoadGraph,from:string,to:string,discovered:Set<string>,incoming='',allowTaxiOnly=true,maxVisits=150000,taxiMode=allowTaxiOnly):ReturnType<typeof route>{
 return turnAwareRoute(graph,from,to,discovered,true,incoming,allowTaxiOnly,maxVisits,maxVisits<150000,taxiMode);
}
export function assignPassenger(taxi:Taxi,graph:RoadGraph,mission:PassengerRequest,discovered?:Set<string>,eligibleStops?:Set<string>):Taxi|null{
 if(taxi.status!=='IDLE'||!passengerCompatible(taxi,mission))return null;
 const approach=vehicleRoadApproach(graph,taxi);
 const start=approach?.toNode??nearest(graph,taxi.position),pickup=nearest(graph,mission.pickup);
 if(!start||!pickup)return null;
 if(discovered){
  // Reuse the dispatch-wide eligibility index instead of scanning the entire
  // discovered network once per taxi and passenger candidate.
  const eligible=eligibleStops??passengerRoadNodes(graph,discovered);
  if(!eligible.has(pickup)||!eligible.has(nearest(graph,mission.dropoff)))return null;
 }
 // Passenger stops must be discovered, but taxis may travel over any road without exploring it.
 // Empty taxis may return from fuel, hotels or rest stops on undiscovered roads.
 // The pickup transfer is operational travel, not exploration; passenger trips
 // remain restricted to discovered roads in the TO_PICKUP -> TO_DROPOFF transition.
 const incoming=approach?.toNode===start?approach.fromNode:'';
 let toPickup=routeTraffic(graph,start,pickup,incoming);
 if(approach&&meters(taxi.position,graph.nodes.get(start)!)>0.5){
  const anchored=routeFromDirectedRoad(graph,approach,pickup);
  toPickup=anchored.path&&anchored.edgeIds?{path:anchored.path,edgeIds:anchored.edgeIds,length:passengerRouteMetres(anchored.path)}:null;
 }
 if(!toPickup||passengerRouteMetres(toPickup.path)>6500)return null;
 return{...taxi,status:'TO_PICKUP',path:toPickup.path,edgeIds:toPickup.edgeIds,journeyEdges:[],leg:0,distanceIntoLeg:0,pickup:mission.pickup,dropoff:mission.dropoff,fare:mission.fare,activeJobId:mission.id,jobSurgeMultiplier:mission.fareMultiplier??1,
  jobTripType:mission.tripType??'local',jobPassengerType:mission.passengerType,jobPassengerCount:mission.partySize,
  jobPickupPlaceKind:mission.pickupPlaceKind,jobPickupPlaceName:mission.pickupPlaceName,
  jobPickupCreatedAt:mission.createdAt,jobPickupDeadlineAt:mission.pickupDeadlineAt,
  jobEstimatedPickupSeconds:undefined,jobEstimatedDirectCost:undefined,
  jobTrafficDelaySeconds:undefined,jobExpectedSatisfaction:undefined,
  jobCustomerSatisfaction:undefined,jobDistanceMeters:undefined,jobDrivenMeters:0,jobFareTotal:undefined};
}
// Systematic exploration: finish undiscovered streets connected to the revealed
// network before pushing the frontier outward. Never choose random destinations.

// A road is eligible for discovery only when it intersects the Black Explorer's
// 150 m territory corridor. Travel through other roads is still permitted.
// Work in locally projected metres, including closest-point checks on segments
// (not merely endpoint checks), to handle long road segments.
export function territoryDiscoveryEdges(graph:RoadGraph,territory:Set<string>,radius=150):Set<string>{
 const allowed=new Set<string>();
 if(!territory.size)return allowed;
 type Segment={a:Point;b:Point};
 const territorySegments:Segment[]=[];
 const seenTerritory=new Set<string>();
 for(const [from,links] of graph.edges){
  const a=graph.nodes.get(from);if(!a)continue;
  for(const edge of links){
   if(!territory.has(edge.id))continue;
   const b=graph.nodes.get(edge.to);if(!b)continue;
   const segmentKey=[from,edge.to].sort().join('|');
   if(seenTerritory.has(segmentKey))continue;
   seenTerritory.add(segmentKey);territorySegments.push({a,b});
  }
 }
 if(!territorySegments.length)return allowed;
 const cell=0.003;
 const grid=new Map<string,Segment[]>();
 const cellKey=(x:number,y:number)=>x+','+y;
 for(const seg of territorySegments){
  const minX=Math.floor((Math.min(seg.a[0],seg.b[0])-0.002)/cell);
  const maxX=Math.floor((Math.max(seg.a[0],seg.b[0])+0.002)/cell);
  const minY=Math.floor((Math.min(seg.a[1],seg.b[1])-0.002)/cell);
  const maxY=Math.floor((Math.max(seg.a[1],seg.b[1])+0.002)/cell);
  for(let x=minX;x<=maxX;x++)for(let y=minY;y<=maxY;y++){
   const k=cellKey(x,y),items=grid.get(k)??[];items.push(seg);grid.set(k,items);
  }
 }
 const pointSegmentDistance=(p:[number,number],a:[number,number],b:[number,number])=>{
  const dx=b[0]-a[0],dy=b[1]-a[1],len=dx*dx+dy*dy;
  const t=len?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/len)):0;
  return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
 };

 for(const [from,links] of graph.edges){
  const a=graph.nodes.get(from);if(!a)continue;
  for(const edge of links){
   const b=graph.nodes.get(edge.to);if(!b)continue;
   const candidates=new Set<Segment>();
   const minX=Math.floor((Math.min(a[0],b[0])-0.002)/cell);
   const maxX=Math.floor((Math.max(a[0],b[0])+0.002)/cell);
   const minY=Math.floor((Math.min(a[1],b[1])-0.002)/cell);
   const maxY=Math.floor((Math.max(a[1],b[1])+0.002)/cell);
   for(let x=minX;x<=maxX;x++)for(let y=minY;y<=maxY;y++)
    for(const seg of grid.get(cellKey(x,y))??[])candidates.add(seg);
   // A crossing or endpoint overlap does not make the whole road eligible.
   // All samples must remain within the Black Surveyor's 150m corridor.
   const nearby=[...candidates];
   if(!nearby.length)continue;
   const steps=Math.max(1,Math.ceil(meters(a,b)/20));
   let fullyInside=true;
   for(let step=0;step<=steps;step++){
    const t=step/steps;
    const p:Point=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
    const latitude=p[1]*Math.PI/180;
    const sx=111320*Math.cos(latitude),sy=111320;
    const point:[number,number]=[p[0]*sx,p[1]*sy];
    if(!nearby.some(seg=>pointSegmentDistance(point,
     [seg.a[0]*sx,seg.a[1]*sy],[seg.b[0]*sx,seg.b[1]*sy])<=radius)){
     fullyInside=false;break;
    }
   }
   if(fullyInside)allowed.add(edge.id);
  }
 }
 return allowed;
}

// Stable ~600m road sections. Longitude width is latitude-adjusted.
export function roadSection(point:Point):string{
 const y=Math.floor(point[1]*111320/600);
 const x=Math.floor(point[0]*111320*Math.cos(point[1]*Math.PI/180)/600);
 return x+':'+y;
}

/** Unique eligible road coverage for one 600m section. */
export function sectionCoverage(graph:RoadGraph,allowed:Set<string>,discovered:Set<string>,section:string):{completed:number;total:number}{
 const ids=new Set<string>();
 for(const [from,links] of graph.edges){
  const a=graph.nodes.get(from);if(!a)continue;
  for(const edge of links){
   if(!allowed.has(edge.id)||ids.has(edge.id))continue;
   const b=graph.nodes.get(edge.to);if(!b)continue;
   if(roadSection([(a[0]+b[0])/2,(a[1]+b[1])/2])===section)ids.add(edge.id);
  }
 }
 let completed=0;for(const id of ids)if(discovered.has(id))completed++;
 return {completed,total:ids.size};
}

// Find a bounded block perimeter through a second road path between junctions.
function blockPerimeter(graph:RoadGraph,from:string,to:string,excludeId:string,allowed?:Set<string>):{nodes:string[];ids:string[]}|null{
 type Item={node:string;distance:number;nodes:string[];ids:string[]};
 const queue:Item[]=[{node:to,distance:0,nodes:[to],ids:[]}],best=new Map<string,number>([[to,0]]);
 for(let i=0;i<queue.length&&i<450;i++){
  let min=i;for(let j=i+1;j<queue.length;j++)if(queue[j].distance<queue[min].distance)min=j;
  [queue[i],queue[min]]=[queue[min],queue[i]];
  const item=queue[i];if(item.distance!==(best.get(item.node)??Infinity))continue;
  if(item.node===from&&item.ids.length>=2)return{nodes:item.nodes,ids:item.ids};
  if(item.distance>850||item.ids.length>=30)continue;
  for(const e of graph.edges.get(item.node)??[]){
   if(e.id===excludeId||(allowed&&!allowed.has(e.id)))continue;
   const next=item.distance+e.meters;if(next>850||next>=(best.get(e.to)??Infinity))continue;
   best.set(e.to,next);queue.push({node:e.to,distance:next,nodes:[...item.nodes,e.to],ids:[...item.ids,e.id]});
  }
 }
 return null;
}

export async function dispatchScout(
 taxi:Taxi,graph:RoadGraph,explored:Set<string>,hq:Point,
 reservedTargets:Set<string>=new Set(),reservedEdges:Set<string>=new Set(),
 _frontierNodes?:string[],_allowedRoads?:Set<string>,discoveryAllowed?:Set<string>,_territoryCovered?:Set<string>,incomingNode?:string,_sectionOwners?:Set<string>,poiTargets?:Point[],requiredFrontier?:Set<string>,sharedRevealed?:Set<string>,shouldContinue?:()=>boolean,regionalCandidates?:Set<string>
):Promise<Taxi>{
 if(taxi.status!=='IDLE')return taxi;
 const start=nearest(graph,taxi.position);
 if(!start)return taxi;
 // An explorer may depart only from a revealed (already discovered) junction.
 // It can discover an adjacent eligible edge, not jump across red transit roads.
 incomingNode??=vehicleRoadApproach(graph,taxi)?.fromNode;
 const revealed=sharedRevealed??new Set(exploredRoadNodes(graph,explored,hq));
 // HQ proximity is not discovery. Every specialist must begin at a node
 // touching an actually purple-discovered road (including successors).
 if(taxi.kind==='explorer'&&
   (!(graph.edges.get(start)??[]).some(e=>explored.has(e.id))||!revealed.has(start)))
  return taxi;
 // Independent road discovery: choose nearby unvisited roads without zones or AI priorities.
 const dist=new Map<string,number>([[start,0]]);
 const previous=new Map<string,{from:string;id:string}>();
 const heap:Array<[number,string]>=[[0,start]];
 const push=(item:[number,string])=>{
  heap.push(item);let i=heap.length-1;
  while(i>0){const p=(i-1)>>1;if(heap[p][0]<=item[0])break;heap[i]=heap[p];i=p;}
  heap[i]=item;
 };
 const pop=():[number,string]|undefined=>{
  if(!heap.length)return undefined;
  const first=heap[0],last=heap.pop()!;
  if(heap.length){let i=0;while(2*i+1<heap.length){let c=2*i+1;
   if(c+1<heap.length&&heap[c+1][0]<heap[c][0])c++;
   if(heap[c][0]>=last[0])break;heap[i]=heap[c];i=c;
  }heap[i]=last;}
  return first;
 };
 // After completing a block, choose the nearest reachable undiscovered road.
 // Search is bounded and runs in the dispatch worker, never the animation loop.
 let best:{from:string;to:string;id:string;distance:number;inside:boolean;local:boolean}|null=null;
 let completionBest:{from:string;to:string;id:string;distance:number;inside:boolean;local:boolean}|null=null;
 let specialistBest:{from:string;to:string;id:string;distance:number;inside:boolean;local:boolean}|null=null;
 let specialistScore=Infinity;
 const specialist=taxi.kind==='explorer'?'balanced' as const:taxi.explorerRole;
 const balanced=taxi.kind==='explorer'&&(specialist==='balanced'||!specialist);
 const roadPriority=(h:string):number=>['motorway','motorway_link'].includes(h)?0:['trunk','trunk_link'].includes(h)?1:['primary','primary_link'].includes(h)?2:['secondary','secondary_link'].includes(h)?3:['tertiary','tertiary_link'].includes(h)?4:['residential','living_street','unclassified'].includes(h)?5:6;
 const forwardPenalty=(from:string,to:string):number=>{
  if(!balanced||!incomingNode||from!==start)return 0;
  if(to===incomingNode)return 2500;
  const a=graph.nodes.get(incomingNode),b=graph.nodes.get(start),c=graph.nodes.get(to);
  if(!a||!b||!c)return 0;
  const scale=Math.cos(b[1]*Math.PI/180),ux=(b[0]-a[0])*scale,uy=b[1]-a[1],vx=(c[0]-b[0])*scale,vy=c[1]-b[1];
  const cosine=(ux*vx+uy*vy)/Math.max(1e-14,Math.hypot(ux,uy)*Math.hypot(vx,vy));
  return cosine<-.5?900:cosine<0?280:0;
 };
 let balancedBestScore=Infinity;
 // POI candidate edges are already indexed near harbours by the worker.
 const poiPoints=specialist==='poi'?(poiTargets??[]):[];
 const specialistMatch=(h:string)=>explorerClassEligible(specialist,h);
 let visits=0;
 const fullRetry=taxi.kind==='explorer'&&taxi.shiftParked&&taxi.explorationMode==='frontier';
 // Major-road specialists search the entire connected discovered-road network,
 // rather than an arbitrary radius or node count. Only an undiscovered road
 // of their own class can be selected as a discovery target.
 const majorRoadScout=specialist==='motorway'||specialist==='trunk'||specialist==='primary'||specialist==='highway'||specialist==='poi';
 const maxSearchMeters=majorRoadScout?Infinity:balanced?15000:taxi.kind==='explorer'&&specialist?15000:fullRetry?Infinity:taxi.kind==='explorer'&&taxi.shiftParked?5000:taxi.explorationMode==='frontier'?5000:3500;
 // Every role, including motorway and recovery searches, must have a finite work limit.
 // The scheduler retries later as more road tiles and discoveries become available.
 const maxScoutVisits=majorRoadScout?18000:12000;
 const SCOUT_SLICE_NODES=384;
 while(heap.length&&visits<maxScoutVisits){
  visits++;
  if(visits%SCOUT_SLICE_NODES===0){
   await new Promise<void>(resolve=>setTimeout(resolve,0));
   if(shouldContinue&&!shouldContinue())return taxi;
  }
  const current=pop();if(!current)break;
  const [distance,node]=current;
  if(distance!==(dist.get(node)??Infinity))continue;
  if(distance>maxSearchMeters)break;
  // Dijkstra visits junctions in increasing travel distance. Once the
  // closest candidate is found, more distant junctions cannot beat it.
  // Completion explorers keep searching for gaps between revealed junctions.
  // Dijkstra expands in ascending travel distance. Once the frontier is
  // farther than the best candidate score, no later candidate can win.
  // This applies to all specialist roles, not only motorway/trunk scouts.
  if((balanced&&best&&distance>best.distance+900)||
     (!specialist&&best&&distance>best.distance)||
     (specialist==='completion'&&completionBest&&distance>completionBest.distance)||
     (specialist!=='completion'&&specialistBest&&distance>specialistScore))break;
  for(const edge of graph.edges.get(node)??[]){
   if(taxi.kind==='explorer'&&edge.taxiOnly)continue;
   if(taxi.kind==='explorer'&&_allowedRoads&&!_allowedRoads.has(edge.id))continue;

   const approach=node===start?incomingNode:previous.get(node)?.from;
   if(approach&&forbiddenRoadTurn(graph,approach,node,edge.to,undefined,taxi.kind!=='explorer',edge.id))continue;
   const isNew=(!regionalCandidates||regionalCandidates.has(edge.id))&&(!discoveryAllowed||discoveryAllowed.has(edge.id))&&!explored.has(edge.id)&&!reservedEdges.has(edge.id)&&!reservedTargets.has(edge.to);
   // Reach the frontier through actual connected graph edges; a transit road
   // does not become discovered merely because it was used to get here.
   if(isNew&&(!requiredFrontier||requiredFrontier.has(node))){
    const inside=revealed.has(node)&&revealed.has(edge.to);
    const candidate={from:node,to:edge.to,id:edge.id,distance,inside,local:true};
    // Nearest undiscovered road by shortest travel distance to its junction.
    if(balanced){
      const score=distance+roadPriority(edge.highway??'')*85+forwardPenalty(node,edge.to);
      if(score<balancedBestScore){best=candidate;balancedBestScore=score;}
     }else if(!best||candidate.distance<best.distance)best=candidate;
     // Green explorers finish undiscovered links between already explored junctions first.
     if(taxi.explorerRole==='completion'&&inside&&(!completionBest||candidate.distance<completionBest.distance))completionBest=candidate;
     if(specialist&&specialist!=='poi'&&specialist!=='completion'){
      if((!discoveryAllowed||discoveryAllowed.has(edge.id))&&specialistMatch(edge.highway??'')&&distance<specialistScore){specialistBest=candidate;specialistScore=distance;}
     }else if(specialist==='poi'&&poiPoints.length){
      // Select the nearest harbour-access road by actual travel distance.
      // Never discard a distant harbour solely because it is >8km away.
      if(distance<specialistScore){specialistBest=candidate;specialistScore=distance;}
     }
   }
   // Transit may use any loaded road class. Only discoveryAllowed roads
   // become explorer targets and get revealed when the vehicle traverses them.
   const next=distance+edge.meters;
   if((taxi.kind!=='explorer'||explored.has(edge.id))&&next<=maxSearchMeters&&next<(dist.get(edge.to)??Infinity)){
    dist.set(edge.to,next);previous.set(edge.to,{from:node,id:edge.id});push([next,edge.to]);
   }
  }
 }
 // Green explorers prefer missing links, falling back to nearest-road expansion.
 if(specialist==='completion')best=completionBest??best;
 else if(specialist&&!balanced)best=specialistBest;
 // Keep specialist scouts moving along the road they are already following.
 // The nearest-frontier search otherwise sends them backwards even when an
 // eligible undiscovered continuation is connected to the current junction.
 if(taxi.kind==='explorer'&&(balanced||(specialist&&specialist!=='completion'&&specialist!=='poi'))&&incomingNode){
  const previousPoint=graph.nodes.get(incomingNode),at=graph.nodes.get(start);
  if(previousPoint&&at){
   const scale=Math.cos(at[1]*Math.PI/180);
   const ax=(at[0]-previousPoint[0])*scale,ay=at[1]-previousPoint[1];
   const am=Math.hypot(ax,ay);
   let forward:{from:string;to:string;id:string;distance:number;inside:boolean;local:boolean}|null=null;
   let forwardAngle=Infinity;
   for(const edge of graph.edges.get(start)??[]){
    if(taxi.kind==='explorer'&&edge.taxiOnly)continue;
    if(edge.to===incomingNode||edge.meters<=0||explored.has(edge.id)||reservedEdges.has(edge.id)||reservedTargets.has(edge.to)||
       (_allowedRoads&&!_allowedRoads.has(edge.id))||(discoveryAllowed&&!discoveryAllowed.has(edge.id))||
       (requiredFrontier&&!requiredFrontier.has(start))||(specialist!=='balanced'&&!balanced&&!specialistMatch(edge.highway??'')))continue;
    const end=graph.nodes.get(edge.to);if(!end||am<1e-12)continue;
    const bx=(end[0]-at[0])*scale,by=end[1]-at[1],bm=Math.hypot(bx,by);
    if(bm<1e-12)continue;
    const cosine=(ax*bx+ay*by)/(am*bm);
    if(cosine>0.5&&-cosine<forwardAngle){
     forwardAngle=-cosine;
     forward={from:start,to:edge.to,id:edge.id,distance:0,inside:false,local:true};
    }
   }
   if(forward)best=forward;
  }
 }
 if(!best)return taxi;
 const block=taxi.explorerRole?null:blockPerimeter(graph,best.from,best.to,best.id,_allowedRoads);
 const keys=[best.from],ids:string[]=[];
 let node=best.from;
 while(node!==start){
  const step=previous.get(node);if(!step)return taxi;
  ids.push(step.id);keys.push(step.from);node=step.from;
 }
 keys.reverse();ids.reverse();
 keys.push(best.to);ids.push(best.id);
 // Connected routes may reverse at junctions when necessary.
 // Before continuing each block perimeter, clear short dead-end branches.
 // Traverse the branch to its tip and return to the SAME junction, then resume
 // the saved perimeter. Limit work per assignment to keep dispatch responsive.
 if(block){
  const perimeterIds=new Set<string>([best.id,...block.ids]);
  const visitedBranches=new Set<string>();
  // Branches are prioritised before the next perimeter segment. There is no
  // distance limit: only a graph-work safety bound against malformed networks.
  const MAX_BRANCH_NODES=12000;
  const branchFrom=(junction:string,previousNode:string|undefined)=>{
   for(const candidate of graph.edges.get(junction)??[]){
    if(taxi.kind==='explorer'&&candidate.taxiOnly)continue;
    if(perimeterIds.has(candidate.id)||visitedBranches.has(candidate.id)||explored.has(candidate.id)||
       reservedEdges.has(candidate.id)||(discoveryAllowed&&!discoveryAllowed.has(candidate.id))||
       (_allowedRoads&&!_allowedRoads.has(candidate.id)))continue;
    if(previousNode&&forbiddenRoadTurn(graph,previousNode,junction,candidate.to,_allowedRoads,taxi.kind!=='explorer',candidate.id))continue;
    // Walk the connected branch and collect its tree edges. If it connects
    // back to another road on the block, it is not a dead-end branch.
    const parent=new Map<string,{from:string;id:string}>();
    const seen=new Set<string>([junction,candidate.to]);
    const stack=[candidate.to];
    parent.set(candidate.to,{from:junction,id:candidate.id});
    let hasCycle=false,overLimit=false;
    for(let cursor=0;cursor<stack.length;cursor++){
     if(stack.length>MAX_BRANCH_NODES){overLimit=true;break;}
     const node=stack[cursor];
     for(const edge of graph.edges.get(node)??[]){
      if(taxi.kind==='explorer'&&edge.taxiOnly)continue;
      if(edge.to===parent.get(node)?.from)continue;
      if(perimeterIds.has(edge.id)||edge.to===junction){hasCycle=true;continue;}
      if((_allowedRoads&&!_allowedRoads.has(edge.id))||
         (discoveryAllowed&&!discoveryAllowed.has(edge.id)))continue;
      if(seen.has(edge.to)){hasCycle=true;continue;}
      if(explored.has(edge.id)||reservedEdges.has(edge.id)||visitedBranches.has(edge.id)){
       // An already explored exit means this is not a terminal branch.
       hasCycle=true;continue;
      }
      seen.add(edge.to);parent.set(edge.to,{from:node,id:edge.id});stack.push(edge.to);
     }
    }
    if(hasCycle||overLimit)continue;
    // Depth-first traversal covers each side branch before returning to its
    // parent junction, then resumes the original block perimeter.
    const children=new Map<string,Array<{to:string;id:string}>>();
    for(const [to,entry] of parent){
     const list=children.get(entry.from)??[];list.push({to,id:entry.id});children.set(entry.from,list);
    }
    type Frame={node:string;index:number};
    const frames:Frame[]=[{node:junction,index:0}];
    while(frames.length){
     const frame=frames[frames.length-1],options=children.get(frame.node)??[];
     if(frame.index>=options.length){
      frames.pop();
      if(frames.length){
       const p=parent.get(frame.node)!;
       keys.push(p.from);ids.push(p.id);
      }
      continue;
     }
     const edge=options[frame.index++];
     keys.push(edge.to);ids.push(edge.id);visitedBranches.add(edge.id);
     frames.push({node:edge.to,index:0});
    }
   }
  };
  for(let i=1;i<block.nodes.length;i++){
   const junction=keys[keys.length-1];
   const previousNode=keys.length>1?keys[keys.length-2]:undefined;
   branchFrom(junction,previousNode);
   keys.push(block.nodes[i]);ids.push(block.ids[i-1]);
  }
 }
 // Prefer a continuous forward corridor rather than a short segment and distant reversal.
 const planned=new Set(ids);
 let cursor=keys[keys.length-1];
 let extraMeters=0;
 const corridorSpecialist=taxi.kind==='explorer'&&(balanced||['motorway','trunk','primary','secondary','tertiary','residential','rural','service'].includes(taxi.explorerRole??''));
 const maxSegments=corridorSpecialist?160:24;
 const maxMeters=corridorSpecialist?16000:900;
 const turnCost=(from:string,at:string,to:string):number=>{
  const a=graph.nodes.get(from),b=graph.nodes.get(at),c=graph.nodes.get(to);
  if(!a||!b||!c)return 2;
  const scale=Math.cos(b[1]*Math.PI/180);
  const ux=(b[0]-a[0])*scale,uy=b[1]-a[1];
  const vx=(c[0]-b[0])*scale,vy=c[1]-b[1];
  const mag=Math.hypot(ux,uy)*Math.hypot(vx,vy);
  return mag>1e-14?1-(ux*vx+uy*vy)/mag:2;
 };
 for(let step=0;step<(block?0:maxSegments)&&extraMeters<maxMeters;step++){
  const previousNode=keys.length>1?keys[keys.length-2]:undefined;
  const links=(graph.edges.get(cursor)??[]).filter(edge=>
   (taxi.kind!=='explorer'||!edge.taxiOnly)&&
   (taxi.kind!=='explorer'||!_allowedRoads||_allowedRoads.has(edge.id))&&
   // A regional candidate shortlist locates the first road. It must not
   // truncate an otherwise contiguous corridor in the same road class.
   (!discoveryAllowed||discoveryAllowed.has(edge.id))&&!explored.has(edge.id)&&
   !reservedEdges.has(edge.id)&&!planned.has(edge.id)&&
   !reservedTargets.has(edge.to)&&edge.meters>0&&edge.to!==previousNode&&
   (!previousNode||!forbiddenRoadTurn(graph,previousNode,cursor,edge.to,undefined,taxi.kind!=='explorer',edge.id,ids.at(-1)))
  );
  if(!links.length)break;
  links.sort((a,b)=>{
   if(corridorSpecialist&&previousNode){
    const turnA=turnCost(previousNode,cursor,a.to);
    const turnB=turnCost(previousNode,cursor,b.to);
    if(Math.abs(turnA-turnB)>0.02)return turnA-turnB;
   }
   const ai=revealed.has(a.to)?0:1,bi=revealed.has(b.to)?0:1;
   return ai-bi||(balanced?roadPriority(a.highway??'')-roadPriority(b.highway??''):0)||a.meters-b.meters;
  });
  const edge=links[0];
  keys.push(edge.to);ids.push(edge.id);planned.add(edge.id);
  extraMeters+=edge.meters;cursor=edge.to;
 }
 reservedTargets.add(cursor);
 for(const id of ids)reservedEdges.add(id);
 return {...taxi,status:'EXPLORING',path:keys.map(k=>graph.nodes.get(k)!),
  edgeIds:ids,discoveryEdgeIds:discoveryAllowed?ids.filter(id=>discoveryAllowed.has(id)):ids,journeyEdges:[],leg:0,distanceIntoLeg:0,
  pickup:undefined,dropoff:undefined,fare:0,explorationSection:undefined,explorationSectionCompleted:undefined,explorationSectionTotal:undefined,scoutingRuns:(taxi.scoutingRuns??0)+1};
}
// Authoritative movement integrates bounded acceleration/braking in real
// seconds; UI animation interpolates only between confirmed positions.
const clamp=(value:number,low:number,high:number)=>Math.max(low,Math.min(high,value));
// Road graphs are keyed by OSM node IDs, not coordinate strings.
// Cache an edge-ID speed index per graph snapshot to avoid O(E) work per frame.
const roadSpeedIndex=new WeakMap<RoadGraph,{nodes:number;groups:number;speeds:Map<string,number>}>();
const realRoadId=(id:string)=>/^\d+:\d+:\d+$/.test(id);
function loadedOSMEdge(graph:RoadGraph,id:string){
 if(!realRoadId(id))return undefined;
 const [,a,b]=id.split(':');
 if(!graph.nodes.has(a)||!graph.nodes.has(b))return undefined;
 return (graph.edges.get(a)??[]).find(e=>e.id===id&&e.to===b)||
  (graph.edges.get(b)??[]).find(e=>e.id===id&&e.to===a);
}
export function roadSegmentLoaded(graph:RoadGraph,id:string):boolean{
 // Older synthetic/non-OSM test and special-purpose paths retain existing handling.
 return !realRoadId(id)||!!loadedOSMEdge(graph,id);
}
export function speedForEdge(graph:RoadGraph,id:string|undefined):number{
 if(!id)return 50;
 const actual=loadedOSMEdge(graph,id);
 if(actual)return actual.speedKph;
 if(realRoadId(id))return 50;
 // The graph is append-only during tile streaming. Rebuild the legacy
 // edge-ID index when its shape changes, not for each vehicle tick.
 let index=roadSpeedIndex.get(graph);
 if(!index||index.nodes!==graph.nodeKeys.length||index.groups!==graph.edges.size){
  const speeds=new Map<string,number>();
  for(const links of graph.edges.values())for(const edge of links)speeds.set(edge.id,edge.speedKph);
  index={nodes:graph.nodeKeys.length,groups:graph.edges.size,speeds};
  roadSpeedIndex.set(graph,index);
 }
 return index.speeds.get(id)??50;
}
/** Direction-specific limits may differ on the same OSM way. */
export function speedForDirectedEdge(graph:RoadGraph,id:string|undefined,start:Point,end:Point):number{
 if(id&&realRoadId(id)){
  const anchor=directedRoadLeg(graph,id,start,end);
  const edge=anchor&&(graph.edges.get(anchor.fromNode)??[]).find(e=>e.id===id&&e.to===anchor.toNode);
  if(edge)return edge.speedKph;
 }
 return speedForEdge(graph,id);
}
export function advanceTaxi(taxi:Taxi,graph:RoadGraph,realSeconds:number,gameAt=trafficGameTime(),speedMultiplier=1):{taxi:Taxi;crossed:string[];distanceMeters:number;blockedTurn?:boolean;waitingForRoadData?:boolean}{
 if(taxi.status==='IDLE'||taxi.path.length<2||!Number.isFinite(realSeconds)||realSeconds<=0)return{taxi,crossed:[],distanceMeters:0};
 const t={...taxi};
 const crossed:string[]=[];
 let distanceMeters=0;
 // Congestion affects passenger taxis; explorers keep their established speed.
 // Consume the entire supplied movement interval. The live loop separately
 // caps foreground frame delays and excludes background/offline time.
 // Silently truncating here prevented valid long ticks from reaching arrivals.
 let time=realSeconds*GAME_SPEED;
 const dynamics=drivingDynamics(taxi);
 const multiplier=Number.isFinite(speedMultiplier)?clamp(speedMultiplier,.15,1):1;
 const passengerTaxi=!taxi.kind||taxi.kind==='taxi';
 const stopAtNext=taxi.status==='REPOSITIONING'&&taxi.repositionStopPending||
  taxi.kind==='explorer'&&taxi.explorationStopPending;
 // Cache only within this integration call. Newly streamed roads, incidents,
 // changed paths and weather immediately affect the next simulation tick.
 const caps=new Map<number,number>(),anchors=new Map<number,DirectedRoadAnchor|undefined>();
 const anchorAt=(leg:number)=>{
  if(!anchors.has(leg))anchors.set(leg,directedRoadLeg(graph,t.edgeIds[leg]??'',t.path[leg],t.path[leg+1]));
  return anchors.get(leg);
 };
 const capAt=(leg:number)=>{
  const cached=caps.get(leg);if(cached!==undefined)return cached;
  const id=t.edgeIds[leg],a=t.path[leg],b=t.path[leg+1];
  if(!a||!b||!roadSegmentLoaded(graph,id??'')){caps.set(leg,0);return 0;}
  const anchor=realRoadId(id??'')?anchorAt(leg):undefined;
  const directed=anchor&&(graph.edges.get(anchor.fromNode)??[]).find(e=>e.id===id&&e.to===anchor.toNode);
  const posted=directed?.speedKph??speedForEdge(graph,id);
  const limit=Number.isFinite(posted)?clamp(posted,5,160):50;
  const traffic=passengerTaxi?trafficFactor(limit,gameAt,a,id):1;
  const cap=Math.max(.15,limit*traffic*multiplier/3.6);
  caps.set(leg,cap);return cap;
 };
 const exitAt=(leg:number)=>{
  const cap=capAt(leg);
  if(stopAtNext||leg>=t.path.length-2)return 0;
  let exit=cap,ahead=0;
  // Propagate approaching lower limits, corners and stops backward along
  // enough actual road distance to brake. Bound dense OSM micro-segments.
  for(let i=leg;i<t.path.length-1&&i<leg+256;i++){
   let vertex=0;
   if(i<t.path.length-2&&capAt(i+1)>0){
    const from=realRoadId(t.edgeIds[i]??'')?anchorAt(i):undefined;
    const next=realRoadId(t.edgeIds[i+1]??'')?anchorAt(i+1):undefined;
    const invalid=realRoadId(t.edgeIds[i+1]??'')&&!next||
     !!(from&&next&&(from.toNode!==next.fromNode||
      forbiddenRoadTurn(graph,from.fromNode,from.toNode,next.toNode,undefined,passengerTaxi,next.edgeId,from.edgeId)));
    if(!invalid)vertex=Math.min(capAt(i),capAt(i+1),cornerSpeedMps(t.path[i],t.path[i+1],t.path[i+2],dynamics.lateral));
   }
   exit=Math.min(exit,brakingEnvelope(vertex,ahead,dynamics.braking));
   if(vertex===0||ahead>=exit*exit/(2*dynamics.braking)||i===t.path.length-2)return exit;
   ahead+=meters(t.path[i+1],t.path[i+2]);
   if(ahead>=exit*exit/(2*dynamics.braking))return exit;
  }
  // With unusually dense geometry do not assume road beyond the bound
  // is clear: keep enough margin to stop within the inspected distance.
  return Math.min(exit,brakingEnvelope(0,ahead,dynamics.braking));
 };
 while(time>0.00001&&t.leg<t.path.length-1){
  const a=t.path[t.leg],b=t.path[t.leg+1];
  const activeId=t.edgeIds[t.leg]??'';
  if(!roadSegmentLoaded(graph,activeId)){
   t.speedKph=0;t.waitingForRoadData=true;
   return {taxi:t,crossed,distanceMeters,waitingForRoadData:true};
  }
  t.waitingForRoadData=undefined;
  const next=anchorAt(t.leg);
  if(realRoadId(activeId)&&!next){t.speedKph=0;return {taxi:t,crossed,distanceMeters,blockedTurn:true};}
  if(t.distanceIntoLeg<=.01){
   const incoming=vehicleRoadApproach(graph,t);
   if(next&&incoming&&(incoming.toNode!==next.fromNode||
    forbiddenRoadTurn(graph,incoming.fromNode,incoming.toNode,next.toNode,undefined,!t.kind||t.kind==='taxi',next.edgeId,incoming.edgeId))){
    t.speedKph=0;return {taxi:t,crossed,distanceMeters,blockedTurn:true};
   }
  }
  const length=meters(a,b);
  const remaining=Math.max(0,length-t.distanceIntoLeg);
  const step=integrateLegMotion((t.speedKph??0)/3.6,capAt(t.leg),exitAt(t.leg),remaining,time,dynamics);
  t.speedKph=step.speed*3.6;
  t.distanceIntoLeg+=step.distance;
  distanceMeters+=step.distance;
  if(step.distance>0){t.routeInvalid=undefined;t.blockedRouteRetryAt=undefined;}
  const fraction=length>0?clamp(t.distanceIntoLeg/length,0,1):1;
  t.position=[a[0]+(b[0]-a[0])*fraction,a[1]+(b[1]-a[1])*fraction];
  time-=step.seconds;
  if(step.arrived){
   const id=t.edgeIds[t.leg];if(id)crossed.push(id);
   const approach=id?directedRoadLeg(graph,id,a,b):undefined;
   t.lastRoadFrom=approach?.fromNode??key(a);t.lastRoadTo=approach?.toNode??key(b);t.lastRoadId=id;
   t.leg++;t.distanceIntoLeg=0;t.position=b;
   if(t.leg>=t.path.length-1||stopAtNext)t.speedKph=0;
   if(stopAtNext)break;
  }
  if(step.seconds<=0&&!step.arrived)break;
 }
 return{taxi:t,crossed,distanceMeters};
}
export function tickTaxi(taxi:Taxi,graph:RoadGraph,seconds:number,_discoveredRoads?:Set<string>,gameAt=trafficGameTime(),speedMultiplier=1):{taxi:Taxi;earned:number;finished:boolean;discovered:string[];distanceMeters:number}{
 if(taxi.status==='IDLE'||taxi.status==='REFUELLING'||taxi.status==='PAUSED')return{taxi,earned:0,finished:false,discovered:[],distanceMeters:0};
 const passenger=taxi.status==='TO_PICKUP'||taxi.status==='TO_DROPOFF';
 // A corrupt saved itinerary must not become an instant paid arrival.
 if(passenger&&(!taxi.path.length||taxi.edgeIds.length!==taxi.path.length-1||!Number.isInteger(taxi.leg)||taxi.leg<0||taxi.leg>taxi.edgeIds.length||!Number.isFinite(taxi.distanceIntoLeg)||taxi.distanceIntoLeg<0||taxi.leg===taxi.edgeIds.length&&meters(taxi.position,taxi.path[taxi.leg])>.5))
  return {taxi:{...taxi,speedKph:0,routeInvalid:true},earned:0,finished:false,discovered:[],distanceMeters:0};
 const passengerTarget=taxi.status==='TO_PICKUP'?taxi.pickup:taxi.dropoff;
 if(passenger&&taxi.leg===taxi.edgeIds.length&&passengerTarget&&meters(taxi.position,passengerTarget)>100)
  return {taxi:{...taxi,speedKph:0,routeInvalid:true},earned:0,finished:false,discovered:[],distanceMeters:0};
 if(taxi.status==='TO_PICKUP'&&taxi.leg===taxi.edgeIds.length&&taxi.pickupRouteRetryAt&&Date.now()<taxi.pickupRouteRetryAt)
  return {taxi,earned:0,finished:false,discovered:[],distanceMeters:0};
 setTrafficGameTime(gameAt);
 const advanced=advanceTaxi(taxi,graph,seconds,gameAt,speedMultiplier);
 // Only completed graph edges are discovered. advanceTaxi reports an edge
 // when the vehicle reaches its destination node, never partway through.
 // Discovery is not the same as driving: transit on another category never reveals it.
  // ONLY dedicated explorers may discover roads. Passenger taxis always
  // drive on the discovered network and never convert a traversed edge to
  // purple, including on pickup, drop-off and operational return trips.
  // Explorer assignments are the sole authority for new discoveries.
  const poiRoadTravel=taxi.kind==='explorer'&&taxi.explorerRole==='poi'&&
   !taxi.ferryTrip&&!taxi.recoveryTransitOnly&&
   (taxi.status==='EXPLORING'||taxi.status==='RETURNING');
  const operationalDiscovery=taxi.kind==='explorer'&&taxi.status==='RETURNING'&&
   !taxi.recoveryTransitOnly&&
   Boolean(taxi.restStopId||taxi.refillDestination||taxi.serviceDestination);
  // POI explorers discover every *real completed road edge* they drive over,
  // regardless of whether a worker included the ID in discoveryEdgeIds.
  // Passenger taxis, ferry transfers and other specialist roles keep their rules.
  const eligible=taxi.kind==='explorer'?new Set(
   poiRoadTravel?taxi.edgeIds:
   taxi.status==='EXPLORING'?(taxi.discoveryEdgeIds??[]):
   operationalDiscovery?taxi.edgeIds:[]):null;
  // Assignment eligibility is shared across explorer variants. No road-class
  // condition is applied at traversal time (including legacy motorway IDs).
  const newlyDiscovered=eligible&&!taxi.recoveryTransitOnly&&!taxi.ferryTrip?
   advanced.crossed.filter(id=>eligible.has(id)):[];
 let t={...advanced.taxi,journeyEdges:[...(taxi.journeyEdges??[]),...newlyDiscovered],
  // Measure the actual passenger movement continuously; never freeze the
  // meter when a route exceeds its original estimated distance.
  ...(taxi.status==='TO_DROPOFF'?{jobDrivenMeters:
   Math.max(0,(taxi.jobDrivenMeters??0)+advanced.distanceMeters)}:{})};
 // Missing streamed coverage is not an illegal turn: preserve the entire
 // route, current distance and job. Do not fabricate discovery or a fare.
 if(advanced.waitingForRoadData)return {taxi:t,earned:0,finished:false,discovered:newlyDiscovered,distanceMeters:advanced.distanceMeters};
 // Final movement guard: saved or asynchronous routes must not perform an
 // illegal reversal even if they escaped the current dispatch validator.
 if(advanced.blockedTurn){
  if(t.kind==='explorer'&&t.distanceIntoLeg<=.01){
   t={...t,status:'IDLE',path:[],edgeIds:[],leg:0,distanceIntoLeg:0,speedKph:0,
    routeInvalid:true,discoveryEdgeIds:[],escapeTransitEdgeIds:[],journeyEdges:[],
    explorationStopPending:undefined};
  }else if(passenger||t.kind==='explorer'){
   // The async passenger watchdog owns rerouting. Hold the exact road
   // and actual job instead of a synchronous search on every frame.
   t={...t,speedKph:0,routeInvalid:true};
  }else if(!t.blockedRouteRetryAt||Date.now()>=t.blockedRouteRetryAt){
   const approach=vehicleRoadApproach(graph,t),destination=t.path.at(-1);
   const target=destination?nearest(graph,destination):'';
   const onward=approach&&target?(t.status==='TO_DROPOFF'&&_discoveredRoads?
    routeDiscovered(graph,approach.toNode,target,_discoveredRoads,approach.fromNode,true):
    route(graph,approach.toNode,target,approach.fromNode,!t.kind||t.kind==='taxi')):null;
   if(onward&&onward.edgeIds.length)t={...t,path:onward.path,edgeIds:onward.edgeIds,leg:0,distanceIntoLeg:0,routeInvalid:false,blockedRouteRetryAt:undefined};
   else t={...t,speedKph:0,routeInvalid:true,blockedRouteRetryAt:Date.now()+15000};
  }
  return {taxi:t,earned:0,finished:false,discovered:newlyDiscovered,distanceMeters:advanced.distanceMeters};
 }
 if(t.kind==='explorer'&&t.explorationStopPending&&advanced.crossed.length){
  t={...t,status:'IDLE',path:[],edgeIds:[],leg:0,distanceIntoLeg:0,
   speedKph:0,explorationStopPending:undefined,journeyEdges:[]};
  return {taxi:t,earned:0,finished:false,discovered:newlyDiscovered,distanceMeters:advanced.distanceMeters};
 }
 // The driver has gone off duty or needs fuel. Stop at the first
 // completed directed OSM junction, never teleport to a nearest node or
 // continue across the network while off shift.
 if(t.status==='REPOSITIONING'&&t.repositionStopPending&&advanced.crossed.length){
  const stopped:Taxi={...t,status:'IDLE',path:[],edgeIds:[],leg:0,
   distanceIntoLeg:0,speedKph:0,repositionTarget:undefined,coverageRegionId:undefined,
   repositionStopPending:undefined,journeyEdges:[]};
  return {taxi:stopped,earned:0,finished:false,
   discovered:[],distanceMeters:advanced.distanceMeters};
 }
 if(t.leg<t.path.length-1)return{taxi:t,earned:0,finished:false,discovered:newlyDiscovered,distanceMeters:advanced.distanceMeters};
 if(passenger&&passengerTarget&&meters(t.position,passengerTarget)>100)
  return {taxi:{...t,speedKph:0,routeInvalid:true},earned:0,finished:false,discovered:newlyDiscovered,distanceMeters:advanced.distanceMeters};
 if(t.status==='TO_PICKUP'&&t.dropoff){
  const approach=vehicleRoadApproach(graph,t);
  const from=approach?.toNode??nearest(graph,t.position),to=nearest(graph,t.dropoff);
  const next=_discoveredRoads?routeDiscovered(graph,from,to,_discoveredRoads,
   approach?.toNode===from?approach.fromNode:'',false,
   t.jobTripType==='regional'||t.jobTripType==='intercity'?100000:150000,true):
   route(graph,from,to,approach?.toNode===from?approach.fromNode:'');
  if(next&&next.path.length>1){
   const actualMeters=next.path.slice(1).reduce((sum,p,i)=>sum+meters(next.path[i],p),0);
   // One-time predicted congestion on the *verified passenger route*;
   // historical traffic is not claimed to be measured GPS data.
   let estimatedTrafficDelaySeconds=0;
   for(let i=0;i<next.edgeIds.length;i++){
    const distance=meters(next.path[i],next.path[i+1]);
    if(!(distance>0))continue;
    const speed=speedForDirectedEdge(graph,next.edgeIds[i],next.path[i],next.path[i+1]);
    const freeFlow=distance/(Math.max(5,speed)/3.6);
    const congested=trafficTravelSeconds(distance,speed,gameAt,next.path[i],next.edgeIds[i]);
    if(Number.isFinite(congested))estimatedTrafficDelaySeconds+=Math.max(0,congested-freeFlow);
   }
   const actualSatisfaction=t.jobPickupCreatedAt!==undefined?
    passengerPickupSatisfaction({createdAt:t.jobPickupCreatedAt,
     pickupDeadlineAt:t.jobPickupDeadlineAt,passengerType:t.jobPassengerType,
     pickupPlaceKind:t.jobPickupPlaceKind},Date.now(),0):undefined;
   t={...t,status:'TO_DROPOFF',path:next.path,edgeIds:next.edgeIds,leg:0,distanceIntoLeg:0,routeInvalid:undefined,pickupRouteRetryAt:undefined,
    jobCustomerSatisfaction:actualSatisfaction,
    jobTrafficDelaySeconds:Math.round(estimatedTrafficDelaySeconds),
    fare:pricedPassengerFare(actualMeters,t.jobSurgeMultiplier??1),
    jobDistanceMeters:actualMeters,jobDrivenMeters:0,jobFareTotal:undefined,
    jobTripType:actualMeters>=50000?'intercity':actualMeters>=10000?'regional':'local'};
   return{taxi:t,earned:0,finished:false,discovered:newlyDiscovered,distanceMeters:advanced.distanceMeters};
  }
  // The pickup was reached, but there is currently no directed passenger
  // route. Keep the booking alive and retry at most once per 15 seconds.
  return {taxi:{...t,speedKph:0,routeInvalid:true,pickupRouteRetryAt:Date.now()+15000},earned:0,finished:false,discovered:newlyDiscovered,distanceMeters:advanced.distanceMeters};
 }
 if(t.status==='RETURNING'&&t.pauseAtHome){
  // A scheduled taxi may only display Zzz when its final road node is
  // genuinely beside the hotel, parking lot or depot selected by routing.
  // Legacy saves without a verified destination must replan their rest stop.
  const scheduledTaxi=(t.kind==='taxi'||!t.kind)&&t.scheduledShiftParked;
  const verified=!scheduledTaxi||!!t.restStopPosition&&
   meters(t.position,t.restStopPosition)<=180;
  t={...t,status:verified?'PAUSED':'IDLE',pauseAtHome:false,
   shiftParked:verified?t.shiftParked:false,
   scheduledShiftParked:verified?t.scheduledShiftParked:false,
   restStopId:verified?t.restStopId:undefined,
   restStopName:verified?t.restStopName:undefined,
   restStopPosition:verified?t.restStopPosition:undefined,
   path:[],edgeIds:[],leg:0,distanceIntoLeg:0,speedKph:0,journeyEdges:[]};
  return{taxi:t,earned:0,finished:false,discovered:newlyDiscovered,distanceMeters:advanced.distanceMeters};
 }
 if(t.status==='RETURNING'&&t.serviceDestination){
  t={...t,status:'SERVICING',path:[],edgeIds:[],leg:0,distanceIntoLeg:0,speedKph:0,serviceUntil:undefined,serviceDestination:undefined,journeyEdges:[]};
  return{taxi:t,earned:0,finished:false,discovered:newlyDiscovered,distanceMeters:advanced.distanceMeters};
 }
 if(t.status==='RETURNING'&&t.refillDestination){
  t={...t,status:'REFUELLING',path:[],edgeIds:[],leg:0,distanceIntoLeg:0,speedKph:0,refillUntil:undefined,journeyEdges:[]};
  return{taxi:t,earned:0,finished:false,discovered:newlyDiscovered,distanceMeters:advanced.distanceMeters};
 }
 const earned=t.status==='TO_DROPOFF'?t.fare:0;
 const completedSatisfaction=earned>0&&Number.isFinite(t.jobCustomerSatisfaction)?
  t.jobCustomerSatisfaction:undefined;
 const discovered=t.kind==='explorer'?[...new Set(t.journeyEdges??[])]:[];
 t={...t,status:'IDLE',path:[],edgeIds:[],leg:0,distanceIntoLeg:0,
  pickup:undefined,dropoff:undefined,fare:0,activeJobId:undefined,pickupRouteRetryAt:undefined,routeInvalid:undefined,waitingForRoadData:undefined,
  recoveryTransitOnly:undefined,repositionTarget:undefined,coverageRegionId:undefined,repositionStopPending:undefined,jobSurgeMultiplier:undefined,
  jobDistanceMeters:undefined,jobTripType:undefined,jobPassengerType:undefined,jobPassengerCount:undefined,jobPickupPlaceKind:undefined,jobPickupPlaceName:undefined,
  jobPickupCreatedAt:undefined,jobPickupDeadlineAt:undefined,jobEstimatedPickupSeconds:undefined,
  jobEstimatedDirectCost:undefined,jobTrafficDelaySeconds:undefined,
  jobExpectedSatisfaction:undefined,jobCustomerSatisfaction:undefined,
  lastPassengerSatisfaction:completedSatisfaction??t.lastPassengerSatisfaction,
  passengerSatisfactionTotal:(t.passengerSatisfactionTotal??0)+(completedSatisfaction??0),
  passengerSatisfactionRatedTrips:(t.passengerSatisfactionRatedTrips??0)+(completedSatisfaction!==undefined?1:0),
  jobDrivenMeters:undefined,jobFareTotal:undefined,journeyEdges:[],speedKph:0,
  completed:t.completed+(earned?1:0)};
 return{taxi:t,earned,finished:earned>0,discovered,distanceMeters:advanced.distanceMeters};
}
