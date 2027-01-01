/** Read-only geography assets. Player state is never sent here. */
export const localDataRoot=(folder:string)=>import.meta.env.BASE_URL+'data/'+folder+'/';
const configured=(import.meta.env.VITE_WORLD_DATA_BASE_URL??'').trim().replace(/\/+$/,'');
export const remoteDataRoot=(folder:string):string|undefined=>configured?configured+'/'+folder+'/':undefined;
export const dataRoot=(folder:string)=>remoteDataRoot(folder)??localDataRoot(folder);
