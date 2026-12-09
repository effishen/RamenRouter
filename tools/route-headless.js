#!/usr/bin/env node
/* Route a DSN with the browser engine in Node, for benchmarks and regression checks.
   Usage: node tools/route-headless.js board.dsn ['{"timeoutMinutes":3,"maxPasses":12}'] [--ses out.ses]
   Prints one JSON line: connections left, rule issues, vias, length and timings. GPL-3.0. */
'use strict';
const fs=require('fs'),path=require('path');
const scripts=path.join(__dirname,'..','scripts');
for(const name of ['geometry','dsn','optimizer','fanout','flexible-finisher','contact-normalizer','router','demo-data'])
  (0,eval)(fs.readFileSync(path.join(scripts,name+'.js'),'utf8')+'\n//# sourceURL='+name+'.js');
const args=process.argv.slice(2),sesAt=args.indexOf('--ses'),sesPath=sesAt>=0?args.splice(sesAt,2)[1]:null;
const file=args[0]||'demo';
const text=file==='demo'?globalThis.RAMEN_DEMO_DSN:fs.readFileSync(file,'utf8');
const options={fanout:true,optimize:true,deepSearch:true,flexibleFinishing:false,reworkExistingRoutes:false,viaInPad:false,preferredDirections:false,maxPasses:12,timeoutMinutes:30,...JSON.parse(args[1]||'{}')};
const yieldTask=()=>new Promise(resolve=>setImmediate(resolve));
const geometry=createRamenGeometry(),dsn=createRamenDSN();
const router=createRamenRouter(geometry,createRamenOptimizer(geometry,yieldTask),createRamenFanout(geometry,yieldTask),yieldTask);
const board=dsn.parse(text,path.basename(file));
geometry.applyBoardEdgeClearance(board,options.boardEdgeClearanceMm);
board.joinZonePads=options.joinZoneNets===true&&(board.pourOutlines?.length||0)>0;
const started=Date.now();let firstComplete=null;
(async()=>{
  const out=await router.route(board,options,message=>{
    if(message?.type==='checkpoint'&&message.stats.unrouted===0&&firstComplete===null)firstComplete=Date.now()-started;
    if(process.env.VERBOSE&&message?.type==='progress'&&message.message&&message.log!==false)console.error('['+((Date.now()-started)/1000).toFixed(1)+'s] '+message.message);
  },()=>false);
  const result=out.board,connection=geometry.connectivity(result),checks=geometry.validate(result);
  const length=result.traces.reduce((sum,t)=>sum+t.points.slice(1).reduce((s,p,i)=>s+Math.hypot(p[0]-t.points[i][0],p[1]-t.points[i][1]),0),0)*result.units.mmPerUnit;
  console.log(JSON.stringify({board:path.basename(file),nets:result.nets.length,pads:result.pads.length,unrouted:connection.unrouted,ruleIssues:checks.totalViolations,vias:result.vias.length,traces:result.traces.length,lengthMm:+length.toFixed(2),seconds:+((Date.now()-started)/1000).toFixed(2),firstCompleteSeconds:firstComplete===null?null:+(firstComplete/1000).toFixed(2),attempts:out.counters?.attempt?.completed}));
  if(sesPath)fs.writeFileSync(sesPath,dsn.exportSes(result,path.basename(file)));
})().catch(error=>{console.error(error.stack||error);process.exit(1);});
