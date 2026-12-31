import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../dist/',import.meta.url));
const args=process.argv.slice(2);const opt=(name,fallback)=>{const i=args.indexOf(name);return i>=0&&args[i+1]?args[i+1]:fallback};const port=Number(opt('--port',process.env.PORT||5173));const host=opt('--host','0.0.0.0');
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json'};
http.createServer(async(req,res)=>{try{let url=new URL(req.url,'http://localhost');let file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));if(!file.startsWith(root)){res.writeHead(403);res.end();return}let bytes=await fs.readFile(file);res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});res.end(bytes)}catch{res.writeHead(404);res.end('Not found')}}).listen(port,host,()=>console.log('TravelEmpire 2.0 listening on '+port));
