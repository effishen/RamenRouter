/* RamenRouter browser host. GPL-3.0-or-later. No server, runtime or network. */
'use strict';
(() => {
  const active = new Set(['inspecting','starting','running','pausing','paused','stopping','clearing','updating_rules','updating_scale','updating_net']);
  const routingOperations = new Set(['run','refine-best','flexible-finish']);
  const subscribers = new Set(), activitySubscribers = new Set();
  const benchmark=createRamenBenchmark();
  const hostGeometry=createRamenGeometry(),ruleMemory=createRamenRuleMemory();
  let profileStorage=null;try{profileStorage=globalThis.localStorage;}catch(_){}
  const ruleProfileStore=ruleMemory.createStore(profileStorage);let pendingRuleReuse=null;
  let benchmarkEnvironment={animationEnabled:true};
  let activitySequence=0;
  let job = null, worker = null, workerUrl = null, inputText = null;
  let netTransaction = null;
  // Finished routing results for the board that is loaded now, newest first.
  let history = [], historySerial = 0;
  function recordHistory() {
    if(!routingOperations.has(job?.operation)||!bestChecked||bestChecked.fromInput)return;
    const st=bestChecked.stats;
    history.unshift({id:String(++historySerial),endedAt:Date.now(),operation:job.operation,state:job.state,seconds:elapsed(),
      settings:{maxPasses:job.settings?.maxPasses,timeoutMinutes:job.settings?.timeoutMinutes,joinZoneNets:!!job.settings?.joinZoneNets,reworkExistingRoutes:!!job.settings?.reworkExistingRoutes},
      stats:{unrouted:st.unrouted,viaCount:st.viaCount,traceLengthMm:st.traceLengthMm,ruleIssues:st.totalViolations??st.clearanceViolations},
      result:{board:bestChecked.board,preview:bestChecked.preview,stats:bestChecked.stats,exports:bestChecked.exports,advice:bestChecked.advice}});
    if(history.length>6)history.length=6;
  }
  let board = null, preview = null, exports = null, bestChecked = null, clearTransaction = null, ruleTransaction = null, scaleTransaction = null, importedNetRules = null, serial = 0, timer = null, watchdog = null;
  const logs = [];
  const base = {appVersion:'0.4.6',engineVersion:'Ramen JS 0.4.6',fanoutVersion:'Ramen SMD escape'};
  function notifyActivity() {
    const update={jobId:job?.id,state:job?.state,phase:job?.phase,activity:job?.activity,lastEngineUpdateAt:job?.lastEngineUpdateAt,operation:job?.operation,counters:job?.counters,deadlineAt:job?.deadlineAt,remainingSeconds:remaining(),startedAt:job?.startedAt,endedAt:job?.endedAt,pausedAt:job?.pausedAt,pausedDurationMs:job?.pausedDurationMs,budgetGeneration:job?.budgetGeneration};
    for(const fn of activitySubscribers){try{fn(update);}catch(_){}}
  }
  function notify() { notifyActivity(); for (const fn of subscribers) { try { fn(state()); } catch (_) {} } }
  function log(message) {
    logs.push(new Date().toLocaleTimeString() + '  ' + String(message));
    if (logs.length > 20000) logs.splice(0,logs.length-20000);
  }
  function elapsed() { return job ? Math.max(0,((job.endedAt||job.pausedAt||Date.now())-job.startedAt-(job.pausedDurationMs||0))/1000) : 0; }
  function remaining() { return routingOperations.has(job?.operation)&&Number.isFinite(job.deadlineAt)?Math.max(0,(job.deadlineAt-(job.endedAt??job.pausedAt??Date.now()))/1000):null; }
  function state() { return {...base,job:job?{...job,elapsedSeconds:elapsed(),remainingSeconds:remaining(),log:logs.slice(-180),history:history.map(item=>({id:item.id,endedAt:item.endedAt,operation:item.operation,state:item.state,seconds:item.seconds,settings:item.settings,stats:item.stats,current:!!exports&&item.result.exports===exports}))}:null}; }
  function kill() {
    if(job?.activity)job.activity={...job.activity,visual:null,sequence:++activitySequence};
    if(worker) {worker.onmessage=null;worker.onerror=null;worker.terminate();} worker=null;
    if(workerUrl) URL.revokeObjectURL(workerUrl); workerUrl=null;
    clearTimeout(timer); timer=null; clearTimeout(watchdog); watchdog=null;
  }
  function rememberChecked(m) {
    if(!m.board||!m.preview||!m.exports||!m.stats?.drcChecked||!m.stats?.widthRulesChecked)return;
    bestChecked={board:m.board,preview:m.preview,stats:m.stats,exports:m.exports,advice:m.advice||{items:[]},fromInput:!!m.fromInput};
    job.bestResult={available:true,unrouted:m.stats.unrouted,remainingPadLinks:m.stats.remainingPadLinks,traceCount:m.stats.traceCount,viaCount:m.stats.viaCount,fromInput:!!m.fromInput};
  }
  function routingSummary(b) {
    return {traceCount:(b?.traces||[]).length,viaCount:(b?.vias||[]).length,
      fixedTraceCount:(b?.traces||[]).filter(t=>t.fixed).length,fixedViaCount:(b?.vias||[]).filter(v=>v.fixed).length};
  }
  function netLayerSettings(b) {
    const directions=createRamenRouter().layerDirections(b?.layers||[]);
    const layers=(b?.layers||[]).map(layer=>({id:layer.index,name:layer.name,preferredDirection:directions.get(layer.index)||null})),all=layers.map(layer=>layer.id);
    const padsByNet=new Map();
    for(const pad of b?.pads||[]) {
      if(!padsByNet.has(pad.net))padsByNet.set(pad.net,[]);
      padsByNet.get(pad.net).push([...new Set(pad.shapes.map(shape=>shape.layer))]);
    }
    const nets=(b?.nets||[]).map(net=>({id:net.id,name:net.name,
      allowedLayers:[...(net.useLayers||all)],importedLayers:[...(importedNetRules?.[net.id]?.layers||net.useLayers||all)],
      preferShort:net.preferShort===true,importedPreferShort:importedNetRules?.[net.id]?.preferShort??(net.preferShort===true),
      padLayers:padsByNet.get(net.id)||[]}));
    return {jobId:job?.id,layers,nets};
  }
  function updateLayerRules() {
    if(!job||!board)return;
    job.boardScale=board.boardScale?structuredClone(board.boardScale):null;
    const settings=netLayerSettings(board),nets=new Map(settings.nets.map(net=>[net.id,net])),rawNets=new Map(board.nets.map(net=>[net.id,net]));
    const same=(a,b)=>a.length===b.length&&a.every(layer=>b.includes(layer));
    job.layerRulesChanged=settings.nets.some(net=>!same(net.allowedLayers,net.importedLayers)||net.preferShort!==net.importedPreferShort);
    job.layerRuleSummary={restrictedNets:settings.nets.filter(net=>net.allowedLayers.length<settings.layers.length).length,
      totalNets:settings.nets.length,shortRouteNets:settings.nets.filter(net=>net.preferShort).length,
      conflictingTraces:(board.traces||[]).filter(trace=>nets.has(trace.net)&&!nets.get(trace.net).allowedLayers.includes(trace.layer)&&!hostGeometry.isPermittedLayerEscape(board,trace,rawNets.get(trace.net))).length,
      inaccessiblePads:settings.nets.reduce((count,net)=>count+net.padLayers.filter(layers=>!layers.some(layer=>net.allowedLayers.includes(layer))).length,0)};
    job.routingRulesChanged=job.layerRulesChanged;job.routingRuleSummary=job.layerRuleSummary;
  }
  function rememberRuleProfile() {
    if(!job||!board||!job.ruleMatchFingerprint)return;
    const profile=ruleMemory.makeProfile(board,job.ruleMatchFingerprint,job.name);
    if(profile)ruleProfileStore.save(profile);
  }
  function offerPreviousRules() {
    pendingRuleReuse=null;job.previousRulesProposal=null;
    const profile=ruleProfileStore.get(),match=ruleMemory.proposal(profile,board,job.ruleMatchFingerprint);
    if(!match){rememberRuleProfile();return;}
    const id=job.id+':'+job.ruleMatchFingerprint;
    pendingRuleReuse={jobId:job.id,id,changes:match.changes};
    job.previousRulesProposal={id,previousName:profile.sourceName||'Previous board',currentName:job.name,changedNets:match.changedNets,matchedNets:match.matchedNets};
    log("Same nets and pins as the last board. You can reuse its routing rules or start fresh.");
  }
  function requireRuleDecision(){if(pendingRuleReuse)throw new Error("Choose whether to keep the last board’s routing rules before continuing.");}
  function restoreBeforeRules(message,error=null) {
    kill();
    const saved=ruleTransaction;ruleTransaction=null;
    if(saved) {
      job={...saved.job,ruleError:error};board=saved.board;preview=saved.preview;
      exports=saved.exports;bestChecked=saved.bestChecked;inputText=saved.inputText;pendingRuleReuse=saved.pendingRuleReuse||null;
    }
    log(message);notify();return state();
  }
  function restoreBeforeClear(message,error=null) {
    kill();
    const saved=clearTransaction;clearTransaction=null;
    if(saved) {
      job={...saved.job,clearError:error};board=saved.board;preview=saved.preview;
      exports=saved.exports;bestChecked=saved.bestChecked;inputText=saved.inputText;pendingRuleReuse=saved.pendingRuleReuse||null;
    }
    log(message);notify();return state();
  }
  function restoreBeforeScale(message,error=null) {
    kill();
    const saved=scaleTransaction;scaleTransaction=null;
    if(saved) {
      job={...saved.job,scaleError:error};board=saved.board;preview=saved.preview;
      exports=saved.exports;bestChecked=saved.bestChecked;inputText=saved.inputText;pendingRuleReuse=saved.pendingRuleReuse||null;
    }
    log(message);notify();return state();
  }
  function restoreBeforeNet(message,error=null) {
    kill();
    const saved=netTransaction;netTransaction=null;
    if(saved) {
      job={...saved.job,netError:error};board=saved.board;preview=saved.preview;
      exports=saved.exports;bestChecked=saved.bestChecked;inputText=saved.inputText;pendingRuleReuse=saved.pendingRuleReuse||null;
    }
    log(message);notify();return state();
  }
  function freezeRunReport(status) {
    if(!routingOperations.has(job?.operation)||!job.runReport)return;
    const retained=benchmark.cleanStats(bestChecked?.stats),report=job.runReport;
    const pausedMs=report.timing.pausedMs+(job.benchmarkPauseReceivedAt!==null&&job.benchmarkPauseReceivedAt!==undefined?Math.max(0,performance.now()-job.benchmarkPauseReceivedAt):0);
    const progress=report.progress.map(point=>({...point})),last=progress.at(-1);
    if(retained&&(!last||last.unrouted!==retained.unrouted||last.traceLengthMm!==retained.traceLengthMm||last.viaCount!==retained.viaCount||last.ruleIssues!==retained.totalViolations)){progress.push({activeMs:report.timing.measuredThroughMs,unrouted:retained.unrouted,traceLengthMm:retained.traceLengthMm,viaCount:retained.viaCount,ruleIssues:retained.totalViolations});if(progress.length>256)progress.splice(1,1);}
    job.runReport={...report,status,final:retained,complete:benchmark.completeStats(retained),progress,timing:{...report.timing,pausedMs},coverage:{partial:true},environment:{...report.environment,...job.benchmarkEnvironment}};
  }
  function stopWithBest(reason,message) {
    if(scaleTransaction)return restoreBeforeScale(message+" Board scale kept. Your previous board is unchanged.");
    if(clearTransaction)return restoreBeforeClear(message+" Routing kept. Your previous board is unchanged.");
    if(netTransaction)return restoreBeforeNet(message+" The net was not changed. Your previous board is unchanged.");
    if(ruleTransaction)return restoreBeforeRules(message+" Routing rules kept. Your previous board is unchanged.");
    freezeRunReport(reason);kill();job.stopReason=reason;job.state=reason;job.phase=reason;job.endedAt=Date.now();job.suggestions={};
    if(job.pausedAt){job.pausedDurationMs=(job.pausedDurationMs||0)+job.endedAt-job.pausedAt;job.pausedAt=null;}
    if(bestChecked) {
      board=bestChecked.board;preview=bestChecked.preview;exports=bestChecked.exports;
      job.stats={...bestChecked.stats};job.routingSummary=routingSummary(board);updateLayerRules();job.advice=bestChecked.advice;job.hasOutput=true;job.revision++;
      recordHistory();
      log(message+" Kept the best checked result: "+job.stats.unrouted+" connections left.");
    } else {
      board=null;preview=null;exports=null;job.stats=null;job.routingSummary=null;job.advice={items:[]};job.hasOutput=false;
      log(message+" There wasn’t a checked result to keep yet.");
    }
    notify();return state();
  }
  function armBudgetTimer(id) {
    clearTimeout(timer);clearTimeout(watchdog);timer=null;watchdog=null;
    const generation=job.budgetGeneration,timeLimit=Math.max(0,job.deadlineAt-Date.now());
    timer=setTimeout(()=>{
      if(id!==serial||!job||!active.has(job.state)||job.budgetGeneration!==generation)return;
      if(!routingOperations.has(job.operation)){stopWithBest('timed_out',"Time’s up.");return;}
      if(job.state==='paused'||job.state==='pausing')return;
      job.resumeState=job.state;job.state='pausing';job.pauseReason='time';
      if(job.activity)job.activity={...job.activity,visual:null,sequence:++activitySequence};
      worker?.postMessage({type:'pause-budget',generation});
      log("Time’s up. Pausing at the next safe point and keeping the current work.");notify();
    },timeLimit);
    if(!routingOperations.has(job.operation))watchdog=setTimeout(()=>{if(id===serial&&job&&active.has(job.state))stopWithBest('timed_out',"This step ran past its time limit and was stopped.");},timeLimit+30000);
  }
  function getSettings(value={}) {
    const s={fanout:true,fanoutOnly:false,optimize:true,deepSearch:true,flexibleFinishing:false,reworkExistingRoutes:false,boardEdgeClearanceMm:null,viaInPad:false,preferredDirections:false,benchmarkMode:false,joinZoneNets:false,maxPasses:12,timeoutMinutes:30,quality:'balanced',...value,neckdown:false};
    // Preparation strategies are chosen by the router, never external settings.
    delete s.layerAccessOnly;delete s.fanoutProfile;
    for(const k of ['fanout','fanoutOnly','optimize','deepSearch','flexibleFinishing','reworkExistingRoutes','viaInPad','preferredDirections','benchmarkMode','joinZoneNets']) if(typeof s[k]!=='boolean') throw new Error(k+" needs to be switched on or off.");
    for(const [k,min,max] of [['maxPasses',1,100],['timeoutMinutes',1,1440]]) {
      if(!Number.isFinite(s[k])||!Number.isInteger(s[k])||s[k]<min||s[k]>max) throw new Error(k+" needs a whole number between "+min+' and '+max+'.');
    }
    if(s.quality!=='balanced')throw new Error("This routing quality setting isn’t supported.");
    if(s.boardEdgeClearanceMm!==null&&(!Number.isFinite(s.boardEdgeClearanceMm)||s.boardEdgeClearanceMm<0||s.boardEdgeClearanceMm>1000))throw new Error('Board-edge clearance needs a number between 0 and 1000 mm, or use the file\'s rule.');
    for(const key of ['gridStep','viaCost'])if(s[key]!==undefined&&(!Number.isFinite(s[key])||s[key]<=0))throw new Error(key+" needs a number greater than zero.");
    if(s.fanoutOnly){s.fanout=true;s.reworkExistingRoutes=false;}
    return s;
  }
  function workerMain() {
    // Yield a real task turn without the repeated minimum delay of nested
    // timers. One worker-local queue serves routing, fanout and refinement.
    const yieldQueue=[],yieldChannel=typeof MessageChannel==='function'?new MessageChannel():null;
    if(yieldChannel)yieldChannel.port1.onmessage=()=>yieldQueue.shift()?.();
    const yieldTurn=()=>new Promise(resolve=>{
      if(yieldChannel){yieldQueue.push(resolve);yieldChannel.port2.postMessage(0);}
      else setTimeout(resolve,0);
    });
    let cancelled=false,deadline=Infinity,activityScale=1,lastSpatialAt=-Infinity;
    const benchmark=createRamenBenchmark();let measurement=null,lastMeasurementAt=-Infinity;
    function measured(stage,fn){const end=measurement?.begin(stage);try{const result=fn();if(result?.then)return result.finally(()=>end?.());end?.();return result;}catch(error){end?.();throw error;}}
    function reportSnapshot(status='running',force=false){if(!measurement)return null;const now=performance.now();if(!force&&now-lastMeasurementAt<1000)return null;lastMeasurementAt=now;return measurement.snapshot(status,true);}
    let managedBudget=false,budgetGeneration=0,pauseRequested=false,pauseResolve=null,pausedAt=null,pausedDurationMs=0;
    let continuationResolve=null,continuationId=null,continuationSerial=0;
    const yieldTask=async()=>{
      await yieldTurn();
      const runReport=reportSnapshot();if(runReport)self.postMessage({type:'measurement',runReport});
      while(managedBudget&&!cancelled&&(pauseRequested||Date.now()>=deadline)){
        const gate=new Promise(resolve=>{pauseResolve=resolve;});
        pausedAt=Date.now();measurement?.pause();self.postMessage({type:'budget-paused',generation:budgetGeneration,pausedAt,runReport:reportSnapshot('paused',true)});
        await gate;
      }
    };
    yieldTask.managesBudget=true;
    yieldTask.now=()=>{const now=Date.now();return now-pausedDurationMs-(pausedAt?now-pausedAt:0);};
    yieldTask.requestContinuation=detail=>{
      if(cancelled)return Promise.resolve({action:'finish'});
      continuationId=String(++continuationSerial);pausedAt=Date.now();measurement?.pause();
      self.postMessage({type:'attempts-paused',requestId:continuationId,generation:budgetGeneration,pausedAt,detail,runReport:reportSnapshot('paused',true)});
      return new Promise(resolve=>{continuationResolve=resolve;});
    };
    function resumeBudget(message){
      if(!managedBudget||!Number.isInteger(message.generation)||message.generation<=budgetGeneration||!Number.isFinite(message.deadlineAt))return;
      budgetGeneration=message.generation;deadline=message.deadlineAt;pauseRequested=false;
      if(pausedAt){pausedDurationMs+=Date.now()-pausedAt;pausedAt=null;measurement?.resume();}
      const resolve=pauseResolve;pauseResolve=null;resolve?.();
    }
    let activityNets=new Map();
    function visualInMm(visual) {
      if(!visual||!['pad','via','grid','search','candidate','trace','check'].includes(visual.kind))return null;
      const point=p=>Array.isArray(p)&&p.length>=2&&Number.isFinite(p[0])&&Number.isFinite(p[1]);
      const result={kind:visual.kind,units:'mm',label:String(visual.label||'').slice(0,160)};
      if(Number.isInteger(visual.layer))result.layer=visual.layer;
      if(visual.searchId!==undefined)result.searchId=visual.searchId;
      result.points=(visual.points||[]).slice(0,64).filter(point).map(p=>[p[0]*activityScale,p[1]*activityScale,...(Number.isInteger(p[2])?[p[2]]:[])]);
      let remaining=512;result.paths=[];
      for(const path of (visual.paths||[]).slice(0,32)) {
        if(remaining<2)break;
        const points=(path.points||[]).slice(0,remaining);
        if(points.length<2||!points.every(point)||!Number.isInteger(path.layer))continue;
        result.paths.push({layer:path.layer,points:points.map(p=>[p[0]*activityScale,p[1]*activityScale])});remaining-=points.length;
      }
      if(Array.isArray(visual.bounds)&&visual.bounds.length===4&&visual.bounds.every(Number.isFinite))result.bounds=visual.bounds.map(n=>n*activityScale);
      return result;
    }
    const send=data=>{
      if(measurement&&data.counters)measurement.setRounds(data.counters);
      if(data.type==='activity'&&data.activity?.visual){const now=Date.now();if(now-lastSpatialAt<150)return;lastSpatialAt=now;}
      if(data.activity)data={...data,activity:{...data.activity,visual:visualInMm(data.activity.visual)}};
      self.postMessage(data);
    };
    function checkedActivity(activity) {
      const phase=activity.stage==='advising'?'advising':'checking';
      const netName=activityNets.get(activity.netId);
      const label=activity.visual?.label||(phase==='advising'?"Looking for useful placement changes":"Checking the board layout");
      send({type:'activity',phase,message:label+(netName?' · '+netName:''),activity:{...activity,netName}});
    }
    const dsn=createRamenDSN(), geo=createRamenGeometry(checkedActivity), advisor=createRamenAdvisor(geo), router=createRamenRouter(geo,createRamenOptimizer(geo,yieldTask),createRamenFanout(geo,yieldTask),yieldTask);
    const stage=(phase,message,activity={},writeLog=true)=>send({type:'progress',phase,message,activity,log:writeLog});
    function placementAdvice(b,initialBoard,includeIncomplete,connection=null) {
      try {return advisor.analyze(b,{initialBoard,includeIncomplete,onActivity:checkedActivity,connection});}
      catch(error) {send({type:'progress',message:"Couldn’t check placement advice: "+(error.message||String(error))});return {items:[]};}
    }
    function restrictedSmdNets(b) {
      const candidates=new Set(), copperLayers=new Set(b.layers.map(layer=>layer.index));
      if(copperLayers.size<2)return candidates;
      const nets=new Map(b.nets.map(net=>[net.id,net]));
      for(const pad of b.pads) {
        const padLayers=new Set(pad.shapes.map(shape=>shape.layer)),net=nets.get(pad.net);
        if(padLayers.size!==1||!net)continue;
        const layer=[...padLayers][0],via=b.viaDefs.find(def=>def.name===net.viaName);
        if(!via||!Number.isFinite(via.diameter)||via.diameter<=0||!Number.isInteger(via.fromLayer)||!Number.isInteger(via.toLayer)||via.fromLayer>=via.toLayer||!copperLayers.has(via.fromLayer)||!copperLayers.has(via.toLayer))continue;
        if(b.viaAtSmd&&via.attachAllowed)continue;
        const permitted=(net.useLayers||[...copperLayers]).filter(value=>copperLayers.has(value)&&value>=via.fromLayer&&value<=via.toLayer);
        if(layer>=via.fromLayer&&layer<=via.toLayer&&permitted.some(value=>value!==layer))candidates.add(net.id);
      }
      return candidates;
    }
    function stats(b,full=true,connection=null,validation=null) {
      const c=connection||geo.connectivity(b),v=full?(validation||geo.validate(b)):null;
      let length=0; for(const t of b.traces||[]) for(let i=1;i<t.points.length;i++) length+=Math.hypot(t.points[i][0]-t.points[i-1][0],t.points[i][1]-t.points[i-1][1]);
      return {unrouted:c.unrouted,remainingPadLinks:c.components.reduce((sum,component)=>sum+Math.max(0,component.groups.filter(group=>group.pads?.length).length-1),0),viaCount:(b.vias||[]).length,traceCount:(b.traces||[]).length,traceLengthMm:length*b.units.mmPerUnit,
        inactiveLayerViolations:v?v.violations.filter(issue=>issue.type==='inactive_layer').length:null,clearanceViolations:v?v.clearanceViolations:null,totalViolations:v?(v.totalViolations??v.clearanceViolations):null,viaInPadViolations:v?v.viaInPadViolations:null,outlineViolations:v?v.outlineViolations:null,keepoutViolations:v?v.keepoutViolations:null,drcChecked:!!v,belowNominalWidthTraceCount:v?v.belowNominalWidthTraceCount:null,widthRulesChecked:!!v,
        netCount:b.nets.length,componentCount:new Set(b.pads.map(p=>p.component)).size,layerCount:b.layers.length};
    }
    function geometry(b,connection=null) {
      const s=b.units.mmPerUnit,p=([x,y])=>[x*s,y*s],names=new Map(b.nets.map(net=>[net.id,net.name])),name=n=>names.get(n)||'';
      const pads=[];
      for(const pad of b.pads) for(const sh of pad.shapes) {
        const item={layer:sh.layer,x:pad.x*s,y:pad.y*s,component:pad.component,net:name(pad.net)};
        if(sh.type==='circle') {item.x=sh.cx*s;item.y=sh.cy*s;item.radius=sh.r*s;}
        else {item.points=sh.points.map(p);item.radius=0;}
        pads.push(item);
      }
      const air=(connection||geo.connectivity(b)).airwires||[];
      return {units:'mm',boardScale:b.boardScale,boardEdgeClearanceMm:geo.boardEdgeClearance(b)*s,bounds:[b.bounds.minX*s,b.bounds.minY*s,b.bounds.maxX*s,b.bounds.maxY*s],
        layers:b.layers.map(l=>({id:l.index,name:l.name,signal:true})),
        traces:(b.traces||[]).map(t=>({layer:t.layer,width:t.width*s,points:t.points.map(p),net:name(t.net),...(t.fixed?{fixed:true}:{})})),pads,
        vias:(b.vias||[]).map(v=>({x:v.x*s,y:v.y*s,radius:v.diameter*s/2,net:name(v.net),...(v.fixed?{fixed:true}:{}),fromLayer:Math.min(...v.layers),toLayer:Math.max(...v.layers)})),
        outlines:(b.outlines||[]).map(poly=>poly.map(p)),
        holes:(b.holes||[]).map(poly=>(poly.points||poly).map(p)),
        copperFills:(b.copperFills||[]).map(fill=>({net:name(fill.net),layer:fill.layer,points:fill.points.map(p),holes:(fill.holes||[]).map(poly=>poly.map(p))})),
        airwires:air.map(a=>({net:name(a.net),points:(a.points||[a.from,a.to]).map(p)}))};
    }
    async function checkedResult(result,initialBoard,options,name,initialStats,finalStats,fromInput=false,includeIncomplete=!options.fanoutOnly,prepared=null,writeLog=false) {
      const checkingMessage=prepared?.validation?(prepared.connection?"Saving the checked result.":"Checking connections before saving this result."):"Checking clearances and trace widths before saving this result.";
      stage('checking',checkingMessage,{},writeLog);
      await yieldTask();
      const report=prepared?.validation||measured('checking',()=>geo.validate(result));
      const connection=prepared?.connection||measured('checking',()=>geo.connectivity(result));
      const checkedStats={...finalStats,unrouted:connection.unrouted,remainingPadLinks:connection.components.reduce((sum,component)=>sum+Math.max(0,component.groups.filter(group=>group.pads?.length).length-1),0),totalViolations:report.totalViolations??report.clearanceViolations,belowNominalWidthTraceCount:report.belowNominalWidthTraceCount,drcChecked:true,widthRulesChecked:true};
      measurement?.checkpoint(checkedStats,fromInput);
      finalStats=checkedStats;
      stage('advising',"Checking what’s still missing and what might help.",{},writeLog);
      await yieldTask();
      const advice=measured('advising',()=>placementAdvice(result,initialBoard,includeIncomplete,connection));
      stage('exporting',"Preparing the checked board and its downloads.",{},writeLog);
      await yieldTask();
      return measured('exporting',()=>({board:result,preview:geometry(result,connection),stats:finalStats,advice,fromInput,
        exports:{ses:dsn.exportSes(result,name),dsn:typeof dsn.exportRoutedDsn==='function'?dsn.exportRoutedDsn(result,name):dsn.exportDsn(result,name),report:JSON.stringify({engine:'Ramen JS 0.4.6',settings:options,routingRules:{shorterNets:result.nets.filter(net=>net.preferShort).map(net=>net.name),boardEdgeClearanceMm:geo.boardEdgeClearance(result)*result.units.mmPerUnit},units:result.units,boardScale:result.boardScale,bounds:result.bounds,viaInPadApplied:!!result.viaInPadApplied,sesExport:dsn.exportSesReport(result),initialStats,stats:finalStats,checks:report,advice},null,2)}}));
    }
    self.onmessage=async event=>{
      const m=event.data;
      if(m.type==='stop') {cancelled=true;pauseResolve?.();pauseResolve=null;continuationResolve?.({action:'finish'});continuationResolve=null;continuationId=null;return;}
      if(m.type==='pause-budget'){if(managedBudget&&m.generation===budgetGeneration)pauseRequested=true;return;}
      if(m.type==='extend-budget'){resumeBudget(m);return;}
      if(m.type==='extend-attempts'){
        if(m.requestId!==continuationId||!continuationResolve||!Number.isInteger(m.extraAttempts)||m.extraAttempts<1||m.extraAttempts>100||m.generation<=budgetGeneration)return;
        measurement?.markContinuation?.();
        resumeBudget(m);const resolve=continuationResolve;continuationResolve=null;continuationId=null;
        resolve({action:'continue',extraAttempts:m.extraAttempts,extraTimeMs:m.extraTimeMs||0});return;
      }
      if(!['inspect','run','refine-best','flexible-finish','clear','layer-rules','board-scale','net-edit'].includes(m.type)) return;
      try {
        cancelled=false;deadline=Number.isFinite(m.deadlineAt)?m.deadlineAt:Date.now()+(m.options?.timeoutMinutes||30)*60000;
        const bestAction=m.type==='refine-best'||m.type==='flexible-finish';
        managedBudget=m.type==='run'||bestAction;measurement=managedBudget?benchmark.createCollector({appVersion:'0.4.6',settings:m.options,environment:m.environment}):null;yieldTask.measurement=measurement;lastMeasurementAt=-Infinity;budgetGeneration=m.budgetGeneration||0;pauseRequested=false;pausedAt=null;pausedDurationMs=0;
        if(measurement){const end=measurement.begin('fingerprinting');const boardFingerprint=await benchmark.fingerprint(m.text),workloadFingerprint=await benchmark.fingerprint(JSON.stringify({boardFingerprint,operation:m.type,settings:benchmark.cleanSettings(m.options),appVersion:'0.4.6',protocol:m.options.benchmarkMode?'fixed-work-v1':'normal-v1'}));measurement.setFingerprints(boardFingerprint,workloadFingerprint);end();}
        if(bestAction)measurement?.markContinuation?.();
        stage('reading',"Reading your DSN and its routing rules.");
        await yieldTask();
        const importedBoard=measured('reading',()=>dsn.parse(m.text,m.name));
        if(bestAction&&(!m.seedBoard||m.seedBoard.originalText!==m.text||m.seedBoard.filename!==importedBoard.filename||!m.seedBoard._ast))throw new Error('The checked board changed. Choose the current best result and try again.');
        const b=bestAction?structuredClone(m.seedBoard):importedBoard;measurement?.setNets(b.nets);
        if(m.type!=='inspect')geo.applyBoardEdgeClearance(b,m.options.boardEdgeClearanceMm);
        // Apply the run's chosen policy before checking or saving its input fallback.
        if(m.type==='run'&&typeof m.options.viaInPad==='boolean'){
          b.viaAtSmd=m.options.viaInPad;for(const def of b.viaDefs)def.attachAllowed=m.options.viaInPad;
          b.viaInPadApplied=m.options.viaInPad;b.viaInPadOverride=m.options.viaInPad;
        }
        if(m.type==='run')b.joinZonePads=m.options.joinZoneNets===true&&(b.pourOutlines?.length||0)>0;
        activityScale=b.units.mmPerUnit;activityNets=new Map(b.nets.map(net=>[net.id,net.name]));
        if(m.type==='board-scale') {
          if(!m.board||!m.board._ast||m.board.filename!==b.filename||m.board.originalText!==m.text)throw new Error('The checked board changed. Reopen Board scale and try again.');
          stage('checking','Updating the board measurements. Your checked tracks and vias are kept.');
          // A measurement edit keeps two distinct snapshots: the original
          // routing input for Route again, and today's checked result for the
          // preview/downloads. Never promote generated routes into the input.
          const editedInput=dsn.setBoardScale(b,m.profile),calibratedInput=dsn.parse(editedInput,m.name);
          const edited=dsn.parse(dsn.setBoardScale(m.board,m.profile),m.name);
          edited.originalText=editedInput;edited._ast=calibratedInput._ast;
          for(const key of ['viaInPadApplied','viaInPadOverride'])if(Object.prototype.hasOwnProperty.call(m.board,key))edited[key]=m.board[key];
          activityScale=edited.units.mmPerUnit;activityNets=new Map(edited.nets.map(net=>[net.id,net.name]));
          const finalStats=stats(edited),result=await checkedResult(edited,calibratedInput,m.options,m.name,finalStats,finalStats,false,false,null,true);
          send({type:'scale-updated',editedInput,warnings:edited.warnings||[],...result});return;
        }
        stage('checking','Loaded '+b.nets.length+' nets, '+b.pads.length+' pads and '+b.layers.length+" copper layers. Checking your board.");
        await yieldTask();
        if(m.type==='net-edit') {
          // Edit one net of the current result, then write it back as the
          // board's input so the next run keeps every other route as it is.
          if(!m.board||!m.board._ast||m.board.filename!==b.filename||m.board.originalText!==m.text)throw new Error('The checked board changed. Select the net again.');
          const source=structuredClone(m.board),edit=m.netEdit||{},net=source.nets.find(item=>item.name===edit.net);
          if(!net)throw new Error('This net isn’t on the board. Select it again.');
          let touched=0;
          if(edit.action==='rip-up'){const traces=source.traces.filter(t=>t.net!==net.id||t.fixed),vias=source.vias.filter(v=>v.net!==net.id||v.fixed);touched=source.traces.length-traces.length+source.vias.length-vias.length;source.traces=traces;source.vias=vias;}
          else if(edit.action==='fix'||edit.action==='unfix'){const fixed=edit.action==='fix';for(const item of [...source.traces,...source.vias])if(item.net===net.id&&!!item.fixed!==fixed){item.fixed=fixed;touched++;}}
          else throw new Error('Choose rip up, keep fixed or allow rerouting for this net.');
          if(!touched)throw new Error(edit.action==='rip-up'?'This net has no movable traces or vias to rip up. Fixed routes stay; allow rerouting first.':'This net has no traces or vias to change.');
          const editedInput=dsn.exportRoutedDsn(source,m.name),edited=dsn.parse(editedInput,m.name);
          const finalStats=stats(edited);
          const result=await checkedResult(edited,edited,m.options,m.name,finalStats,finalStats,true,false,null,true);
          result.exports.dsn=editedInput;
          send({type:'net-edited',editedInput,touched,action:edit.action,net:edit.net,warnings:edited.warnings||[],...result});return;
        }
        if(m.type==='clear') {
          // No host state changes until parsing, geometry checks, preview and
          // exports have all succeeded in this worker.
          let clearedInput=dsn.clearRoutingDsn(b);const cleared=dsn.parse(clearedInput,m.name);
          const finalStats=stats(cleared);
          if(cleared.traces.length||cleared.vias.length)throw new Error("Some traces or vias couldn’t be cleared. Your previous board has been kept.");
          const result=await checkedResult(cleared,cleared,m.options,m.name,finalStats,finalStats,true,false,null,true);
          result.exports.dsn=typeof dsn.exportRoutedDsn==='function'?dsn.exportRoutedDsn(cleared,m.name):clearedInput;
          send({type:'cleared',clearedInput,warnings:cleared.warnings||[],...result});return;
        }
        if(m.type==='layer-rules') {
          let editedInput=dsn.setNetRoutingRules(b,m.changes);const edited=dsn.parse(editedInput,m.name);
          const finalStats=stats(edited);
          // Forbidden imported traces remain visible and checked. The user can
          // widen the rule or deliberately clear routing before trying again.
          const result=await checkedResult(edited,edited,m.options,m.name,finalStats,finalStats,true,false,null,true);
          result.exports.dsn=typeof dsn.exportRoutedDsn==='function'?dsn.exportRoutedDsn(edited,m.name):editedInput;
          send({type:'rules-updated',editedInput,warnings:edited.warnings||[],...result});return;
        }
        const inputConnection=measured('checking',()=>geo.connectivity(b));await yieldTask();
        const inputValidation=measured('checking',()=>geo.validate(b)),initial=measured('checking',()=>stats(b,true,inputConnection,inputValidation));
        measurement?.checkpoint(initial,true);
        // Build the fallback before routing starts. Stop never has to validate,
        // analyze or serialize copper on the UI thread after terminating work.
        const initialResult=await checkedResult(b,importedBoard,m.options,m.name,initial,initial,bestAction?!!m.seedFromInput:true,!m.options.fanoutOnly,{connection:inputConnection,validation:inputValidation},true);
        send({type:'loaded',...initialResult,advice:measured('advising',()=>placementAdvice(b,b,false,inputConnection)),checkpointAdvice:initialResult.advice,warnings:b.warnings||[],runReport:reportSnapshot('running',true)});
        await yieldTask();
        if(m.type==='inspect') {
          let ruleMatchFingerprint=null;
          try{ruleMatchFingerprint=await createRamenRuleMemory().fingerprintBoard(b,benchmark.fingerprint);}catch(_){}
          send({type:'ready',ruleMatchFingerprint});return;
        }
        if(m.options.viaInPad===false&&initial.viaInPadViolations){
          const error=new Error("This board already has vias in SMD pads, but that option is off. Clear routing & start over, or turn on Allow vias in SMD pads. Your existing copper has been kept.");
          error.code='VIA_IN_PAD_CONFLICT';throw error;
        }
        if(initial.inactiveLayerViolations) {
          const error=new Error(initial.inactiveLayerViolations+" imported traces use layers you haven’t selected, and they aren’t allowed short pad escapes. Clear routing & start over, or change the net’s routing rules.");
          error.code='NET_LAYER_CONFLICT';throw error;
        }
        // Identify nets that might benefit from permitting in-pad vias.
        // This does not predict that enabling the option will succeed.
        const padViaCandidates=m.options.viaInPad||m.options.fanoutOnly?new Set():restrictedSmdNets(b);
        let lastPreview=0;
        const routeMethod=bestAction?router.refineCurrentBest:router.route;
        if(typeof routeMethod!=='function')throw new Error('Refinement is not available in this copy of RamenRouter. Keep the files together and reopen the app.');
        const out=await routeMethod(b,m.options,message=>{
          if(typeof message==='string') {send({type:'progress',message});return;}
          if(message.type==='activity'){send(message);return;}
          if(message.counters)measurement?.setRounds(message.counters);
          if(message.type==='checkpoint') {
            const fromInput=message.stats.traceCount===initial.traceCount&&message.stats.viaCount===initial.viaCount&&message.stats.unrouted===initial.unrouted;
            // The router report was made immediately before retaining this
            // copied snapshot. Connectivity still runs here for its airwires.
            const prepared=message.validation?{validation:message.validation}:null;
            return checkedResult(message.board,importedBoard,m.options,m.name,initial,message.stats,bestAction?false:fromInput,!m.options.fanoutOnly,prepared).then(checked=>send({type:'checkpoint',...checked,phase:message.phase,pass:message.pass,counters:message.counters,runReport:reportSnapshot('running',true)}));
          }
          const data={type:'progress',phase:message.phase,pass:message.pass,message:message.message,activity:message.activity,log:message.log,counters:message.counters};
          if(message.board && Date.now()-lastPreview>1200) {
            const connection=measured('checking',()=>geo.connectivity(message.board));
            lastPreview=Date.now();data.board=message.board;data.preview=geometry(message.board,connection);data.stats=message.stats||stats(message.board,false,connection);
          } else if(message.stats) data.stats=message.stats;
          send(data);
        },()=>cancelled);
        stage('checking',"Routing search finished. Checking the result to keep.");
        await yieldTask();
        const result=out?.board||out||b,finalConnection=measured('checking',()=>geo.connectivity(result));await yieldTask();
        const finalValidation=measured('checking',()=>geo.validate(result)),finalStats=measured('checking',()=>stats(result,true,finalConnection,finalValidation));
        measurement?.checkpoint(finalStats,false);
        const checked=await checkedResult(result,importedBoard,m.options,m.name,initial,finalStats,false,!m.options.fanoutOnly,{connection:finalConnection,validation:finalValidation},true);
        // A fully prepared result is terminal; do not park it behind a new
        // budget gate after its final exports have already been generated.
        const endState=cancelled||out?.stopped?'stopped':'completed';
        const suggestions=endState==='completed'&&finalStats.unrouted>0&&padViaCandidates.size&&finalConnection.components.some(component=>component.groups.length>1&&padViaCandidates.has(component.net))?{viaInPad:true}:{};
        if(endState==='completed'&&!m.options.fanoutOnly&&finalStats.unrouted>0&&m.options.preferredDirections&&b.layers.length>1)suggestions.relaxDirections=true;
        measurement?.setRounds(out?.counters);
        send({type:'done',state:endState,suggestions,counters:out?.counters,...checked,runReport:measurement?.finish(endState),
          message:finalStats.unrouted===0?(finalStats.totalViolations?"All connections routed, with "+finalStats.totalViolations+" rule issues left. Check them in your PCB editor.":"All connections routed. Export the session and check it in your PCB editor."):finalStats.unrouted+" connections left. Kept the best checked result."});
      } catch(error) {send({type:'error',runReport:measurement?.finish('error'),error:error.message||String(error),code:error.code,stack:error.stack||''});}
    };
  }
  function launch(type,options,changes) {
    const clearing=type==='clear',editingRules=type==='layer-rules',editingScale=type==='board-scale',editingNet=type==='net-edit',transactional=clearing||editingRules||editingScale||editingNet;
    const bestAction=type==='refine-best'||type==='flexible-finish',runLike=routingOperations.has(type);
    const saved=transactional||bestAction?{job,board,preview,exports,bestChecked,inputText,pendingRuleReuse}:null;
    const seed=bestAction?structuredClone(bestChecked):null;
    const ruleMatchFingerprint=type==='inspect'?null:job?.ruleMatchFingerprint||null;
    const routingCleared=!!job?.routingCleared,layerRulesChanged=!!job?.layerRulesChanged,layerRuleSummary=job?.layerRuleSummary||null;
    kill();
    clearTransaction=clearing?saved:null;ruleTransaction=editingRules?saved:null;scaleTransaction=editingScale?saved:null;netTransaction=editingNet?saved:null;pendingRuleReuse=null;
    if(!transactional&&!bestAction) {exports=null;preview=null;board=null;bestChecked=null;}
    const id=++serial;
    const source='"use strict";\n'+[createRamenBenchmark,createRamenRuleMemory,createRamenDSN,createRamenGeometry,createRamenOptimizer,createRamenFanout,...(typeof createRamenFlexibleFinisher==='function'?[createRamenFlexibleFinisher]:[]),...(typeof createRamenContactNormalizer==='function'?[createRamenContactNormalizer]:[]),createRamenRouter,createRamenAdvisor,workerMain].map(fn=>fn.toString()).join('\n')+'\nworkerMain();';
    job={id:String(id),name:job?.name||'board.dsn',state:clearing?'clearing':editingRules?'updating_rules':editingScale?'updating_scale':editingNet?'updating_net':type==='inspect'?'inspecting':'starting',phase:clearing?'clearing':editingRules?'updating_rules':editingScale?'updating_scale':editingNet?'updating_net':'loading',startedAt:Date.now(),settings:options,stats:transactional?saved.job.stats:null,initialStats:null,error:null,clearError:null,ruleError:null,scaleError:null,boardScale:transactional?saved.board.boardScale:null,hasOutput:false,routingCleared,layerRulesChanged,layerRuleSummary,routingSummary:transactional?routingSummary(board):null,suggestions:{},advice:{items:[]},bestResult:{available:false},revision:0,pass:0};
    job.routingRulesChanged=layerRulesChanged;job.routingRuleSummary=layerRuleSummary;job.ruleMatchFingerprint=ruleMatchFingerprint;job.previousRulesProposal=null;
    job.operation=type;job.counters=null;job.runReport=null;
    if(bestAction){job.stats={...seed.stats};job.initialStats={...seed.stats};job.bestResult={available:true,unrouted:seed.stats.unrouted,remainingPadLinks:seed.stats.remainingPadLinks,traceCount:seed.stats.traceCount,viaCount:seed.stats.viaCount,fromInput:seed.fromInput};job.hasOutput=true;job.routingSummary=routingSummary(seed.board);job.boardScale=structuredClone(seed.board.boardScale);job.advice=seed.advice;job.revision=saved.job.revision+1;}
    job.benchmarkEnvironment={browser:String(globalThis.navigator?.userAgent||'Unknown browser').slice(0,160),userAgent:String(globalThis.navigator?.userAgent||'').slice(0,512),platform:String(globalThis.navigator?.platform||'').slice(0,160),hardwareConcurrency:globalThis.navigator?.hardwareConcurrency||null,workerCount:1,animationEnabled:typeof options.animationEnabled==='boolean'?options.animationEnabled:benchmarkEnvironment.animationEnabled,animationChanged:false};job.benchmarkEnvironment.initialAnimationEnabled=job.benchmarkEnvironment.animationEnabled;job.benchmarkPauseReceivedAt=null;
    if(runLike){const collector=benchmark.createCollector({appVersion:base.appVersion,settings:options,environment:job.benchmarkEnvironment},()=>0);if(bestAction)collector.markContinuation?.();job.runReport=collector.snapshot('running',true);}
    job.budgetGeneration=0;job.pausedAt=null;job.pausedDurationMs=0;job.resumeState=null;job.pauseReason=null;job.continuationRequestId=null;
    job.deadlineAt=job.startedAt+(runLike?options.timeoutMinutes*60000:120000);
    job.lastEngineUpdateAt=null;
    job.activity={message:"Getting the board ready…",phase:job.phase,updatedAt:job.startedAt,source:'host',visual:null,sequence:++activitySequence};
    try {
      workerUrl=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
      worker=new Worker(workerUrl);
    } catch(error) {
      if(clearing)restoreBeforeClear("Couldn’t clear routing: "+error.message,error.message);
      if(editingNet)restoreBeforeNet("Couldn’t change the net: "+error.message,error.message);
      if(editingRules)restoreBeforeRules("Couldn’t update routing rules: "+error.message,error.message);
      if(editingScale)restoreBeforeScale("Couldn’t update board scale: "+error.message,error.message);
      if(bestAction){job.error=error.message;stopWithBest('error',"Couldn’t start this step.");}
      throw error;
    }
    worker.onmessage=e=>{
      if(id!==serial||!job||!active.has(job.state))return;
      const m=e.data;
      if(['budget-paused','attempts-paused'].includes(m.type)&&(!runLike||m.generation!==job.budgetGeneration))return;
      if(runLike&&m.runReport){job.runReport={...m.runReport,environment:{...m.runReport.environment,...job.benchmarkEnvironment}};if(job.extendedAttempts)job.runReport={...job.runReport,protocol:'normal-v1',workloadFingerprint:null,settings:{...job.runReport.settings,benchmarkMode:false}};}
      if(m.type==='measurement'){notify();return;}
      if(m.type==='budget-paused'||m.type==='attempts-paused'){
        if(!runLike||m.generation!==job.budgetGeneration)return;
        if(job.state!=='pausing'&&job.state!=='paused')job.resumeState=job.state;
        job.state='paused';job.benchmarkPauseReceivedAt=performance.now();job.pausedAt=Number.isFinite(m.pausedAt)?m.pausedAt:Date.now();
        job.pauseReason=m.type==='attempts-paused'?'attempts':'time';
        job.continuationRequestId=m.type==='attempts-paused'?m.requestId:null;
        if(m.detail?.counters){job.counters=m.detail.counters;job.pass=m.detail.counters.attempt?.current??job.pass;}
        clearTimeout(timer);timer=null;clearTimeout(watchdog);watchdog=null;
        if(job.activity)job.activity={...job.activity,visual:null,sequence:++activitySequence};
        // Nothing changes while the run waits, so show the best checked result
        // and its missing connections instead of the last working state.
        if(bestChecked?.preview&&!bestChecked.fromInput){board=bestChecked.board;preview=bestChecked.preview;job.stats={...bestChecked.stats};job.advice=bestChecked.advice;job.routingSummary=routingSummary(board);job.showingBest=true;job.revision++;}
        log(job.pauseReason==='attempts'?"Routing attempts used. Add more attempts, refine the best result, try flexible finishing, or end this run.":"Time’s up. Add time, refine the best result, try flexible finishing, or end this run.");notify();return;
      }
      job.lastEngineUpdateAt=Date.now();
      if(m.counters){job.counters=m.counters;job.pass=m.counters.attempt?.current??job.pass;}
      if(m.type==='activity'||m.message)job.activity={...(m.activity||{}),visual:m.activity?.visual||null,message:String(m.message||m.activity?.visual?.label||'Working on the board'),phase:m.phase||job.phase,updatedAt:job.lastEngineUpdateAt,source:'engine',sequence:++activitySequence};
      // Spatial updates are small and independent of logs, statistics and board previews.
      if(m.type==='activity'){if(m.phase&&!transactional)job.phase=m.phase;notifyActivity();return;}
      if(m.type==='progress'&&transactional){if(m.message&&m.log!==false)log(m.message);notify();return;}
      if(editingScale) {
        if(m.type==='error'){restoreBeforeScale("Couldn’t update board scale: "+m.error,m.error);return;}
        if(m.type!=='scale-updated')return;
        if(!m.board||!m.preview||!m.exports||!m.stats?.drcChecked||!m.stats?.widthRulesChecked||typeof m.editedInput!=='string'||m.board.traces.length!==saved.board.traces.length||m.board.vias.length!==saved.board.vias.length) {
          restoreBeforeScale("Couldn’t update board scale: there wasn’t a checked result to use.","There wasn’t a checked result to use. Your previous board has been kept.");return;
        }
        board=m.board;preview=m.preview;exports=m.exports;inputText=m.editedInput;
        job.stats=m.stats;job.initialStats=m.stats;job.routingSummary=routingSummary(board);updateLayerRules();
        job.advice=m.advice||{items:[]};job.hasOutput=true;job.state='ready';job.phase='ready';job.endedAt=Date.now();job.revision++;
        rememberChecked(m);scaleTransaction=null;kill();
        // This is a measurement edit, not another timed routing run. A previous
        // benchmark must not mix its old distances with the new physical scale.
        job.runReport=null;log("Board scale updated. Your checked tracks and vias are kept. Measurements now use this board’s scale.");
        for(const warning of m.warnings||[])log("Board note: "+warning);
        notify();return;
      }
      if(editingRules) {
        if(m.type==='error') {restoreBeforeRules("Couldn’t update routing rules: "+m.error,m.error);return;}
        if(m.type!=='rules-updated')return;
        if(!m.board||!m.preview||!m.exports||!m.stats?.drcChecked||!m.stats?.widthRulesChecked||typeof m.editedInput!=='string') {
          restoreBeforeRules("Couldn’t update routing rules: there wasn’t a checked result to use.","There wasn’t a checked result to use. Your previous board has been kept.");return;
        }
        board=m.board;preview=m.preview;exports=m.exports;inputText=m.editedInput;
        job.stats=m.stats;job.initialStats=m.stats;job.routingSummary=routingSummary(board);updateLayerRules();
        job.advice=m.advice||{items:[]};job.hasOutput=true;
        job.state='ready';job.phase='ready';job.endedAt=Date.now();job.revision++;
        rememberChecked(m);ruleTransaction=null;kill();rememberRuleProfile();
        log("Routing rules updated. Your imported traces and vias are kept. Start routing when you’re ready.");
        if(job.layerRuleSummary.conflictingTraces)log(job.layerRuleSummary.conflictingTraces+" imported traces use layers you haven’t selected, and they aren’t allowed short pad escapes. Clear routing & start over, or change these rules.");
        if(job.layerRuleSummary.inaccessiblePads)log(job.layerRuleSummary.inaccessiblePads+" pads don’t reach a selected main routing layer yet. The router will try short fanouts to nearby vias outside the pads. If there’s no room, try another layer.");
        for(const warning of m.warnings||[])log("Board note: "+warning);
        notify();return;
      }
      if(editingNet) {
        if(m.type==='error'){restoreBeforeNet("Couldn’t change the net: "+m.error,m.error);return;}
        if(m.type!=='net-edited')return;
        if(!m.board||!m.preview||!m.exports||!m.stats?.drcChecked||!m.stats?.widthRulesChecked||typeof m.editedInput!=='string'){restoreBeforeNet("Couldn’t change the net: the edited board didn’t pass its checks.","The edited board didn’t pass its checks. Your previous board has been kept.");return;}
        board=m.board;preview=m.preview;exports=m.exports;inputText=m.editedInput;
        job.stats=m.stats;job.initialStats=m.stats;job.routingSummary=routingSummary(board);updateLayerRules();
        job.advice=m.advice||{items:[]};job.hasOutput=true;job.netEdit={net:m.net,action:m.action,touched:m.touched};
        job.state='ready';job.phase='ready';job.endedAt=Date.now();job.revision++;
        rememberChecked(m);netTransaction=null;kill();
        log(m.action==='rip-up'?"Ripped up "+m.touched+" traces and vias of "+m.net+". Route again to connect it; every other route stays as it is.":m.action==='fix'?"Kept "+m.net+"’s "+m.touched+" traces and vias fixed. They stay put, even with Rework existing routes on.":"Allowed "+m.net+"’s "+m.touched+" traces and vias to be rerouted when Rework existing routes is on.");
        notify();return;
      }
      if(clearing) {
        if(m.type==='error') {restoreBeforeClear("Couldn’t clear routing: "+m.error,m.error);return;}
        if(m.type!=='cleared')return;
        if(!m.board||!m.preview||!m.exports||!m.stats?.drcChecked||!m.stats?.widthRulesChecked||typeof m.clearedInput!=='string'||m.board.traces?.length!==0||m.board.vias?.length!==0) {
          restoreBeforeClear("Couldn’t clear routing: the cleared board didn’t pass its checks.","The cleared board didn’t pass its checks. Your previous board has been kept.");return;
        }
        board=m.board;preview=m.preview;exports=m.exports;inputText=m.clearedInput;
        job.stats=m.stats;job.initialStats=m.stats;job.routingSummary=routingSummary(board);updateLayerRules();
        job.advice=m.advice||{items:[]};job.hasOutput=true;job.routingCleared=true;
        job.state='ready';job.phase='ready';job.endedAt=Date.now();job.revision++;
        rememberChecked(m);clearTransaction=null;kill();
        log("All traces and routing vias cleared. Components, pads, nets and rules are kept. Ready to start again.");
        notify();return;
      }
      if(m.type==='checkpoint') {
        rememberChecked(m);
        job.phase=m.phase||'routing';
        job.activity={message:"Saved a checked result: "+m.stats.unrouted+" connections left.",phase:m.phase||'routing',updatedAt:job.lastEngineUpdateAt,source:'engine',visual:null,sequence:++activitySequence};
        if(!job.lastCheckpointLogAt||Date.now()-job.lastCheckpointLogAt>=5000){log(job.activity.message);job.lastCheckpointLogAt=Date.now();}
        notify();return;
      }
      if(m.message&&m.log!==false)log(m.message);
      if(m.board) {board=m.board;job.routingSummary=routingSummary(board);updateLayerRules();}
      if(m.preview) {preview=m.preview;job.revision++;}
      if(m.stats)job.stats={...job.stats,...m.stats};
      if(m.phase)job.phase=m.phase;
      if(m.pass!==undefined&&!job.counters)job.pass=m.pass;
      if(m.type==='loaded') {
        job.zoneNets=[...new Set((board.pourOutlines||[]).map(zone=>board.nets.find(net=>net.id===zone.net)?.name).filter(Boolean))];
        if(importedNetRules===null)importedNetRules=Object.fromEntries(netLayerSettings(board).nets.map(net=>[net.id,{layers:net.allowedLayers.slice(),preferShort:net.preferShort}]));
        updateLayerRules();
        job.initialStats=m.stats;
        rememberChecked({...m,advice:m.checkpointAdvice||m.advice});
        job.advice=m.advice||{items:[]};
        log('Loaded '+job.name+': '+m.stats.netCount+' nets, '+m.stats.unrouted+" connections left.");
        for(const w of m.warnings||[])log("Board note: "+w);
        if(runLike&&job.state!=='stopping') {if(job.state==='pausing'||job.state==='paused')job.resumeState='running';else job.state='running';job.phase=type==='refine-best'?'optimizing':type==='flexible-finish'?'flexible-finishing':'routing';}
      }
      if(m.type==='ready') {job.state=job.stopReason||'ready';job.phase=job.state;job.endedAt=Date.now();kill();if(type==='inspect'&&job.state==='ready'){job.ruleMatchFingerprint=typeof m.ruleMatchFingerprint==='string'&&/^[a-f0-9]{64}$/.test(m.ruleMatchFingerprint)?m.ruleMatchFingerprint:null;offerPreviousRules();}}
      if(m.type==='done') {
        rememberChecked(m);exports=m.exports;job.hasOutput=true;job.state=job.stopReason||m.state;job.phase=job.state;job.endedAt=Date.now();
        job.suggestions=job.state==='completed'?(m.suggestions||{}):{};
        job.advice=m.advice||{items:[]};recordHistory();
        log('Checked result: '+job.stats.unrouted+" connections left, "+(job.stats.totalViolations??job.stats.clearanceViolations)+' rule issues, '+job.stats.belowNominalWidthTraceCount+' undersized traces.');
        kill();
      }
      if(m.type==='error') {job.error=m.error;stopWithBest('error','This step stopped: '+m.error);return;}
      notify();
    };
    worker.onerror=e=>{if(id!==serial||!job||!active.has(job.state))return;const message=e.message||"Routing couldn’t start. Try the latest Chrome, Edge or Firefox.";if(editingNet){restoreBeforeNet("Couldn’t change the net: "+message,message);return;}if(clearing){restoreBeforeClear("Couldn’t clear routing: "+message,message);return;}if(editingRules){restoreBeforeRules("Couldn’t update routing rules: "+message,message);return;}if(editingScale){restoreBeforeScale("Couldn’t update board scale: "+message,message);return;}job.error=message;stopWithBest('error','This step stopped: '+message);};
    try {worker.postMessage({type,text:inputText,name:job.name,options,changes,...(bestAction?{seedBoard:seed.board,seedFromInput:seed.fromInput}:{}),...(editingScale?{board:saved.board,profile:changes}:{}),...(editingNet?{board:saved.board,netEdit:changes}:{}),environment:job.benchmarkEnvironment,deadlineAt:job.deadlineAt,budgetGeneration:job.budgetGeneration});}
    catch(error) {if(editingNet)restoreBeforeNet("Couldn’t change the net: "+error.message,error.message);if(clearing)restoreBeforeClear("Couldn’t clear routing: "+error.message,error.message);if(editingRules)restoreBeforeRules("Couldn’t update routing rules: "+error.message,error.message);if(editingScale)restoreBeforeScale("Couldn’t update board scale: "+error.message,error.message);if(bestAction){job.error=error.message;stopWithBest('error',"Couldn’t start this step.");}throw error;}
    armBudgetTimer(id);
    notify();return state();
  }
  function requireIdle(){if(job&&active.has(job.state))throw new Error("Stop the current step before starting another.");}
  async function importText(text,name) {
    requireIdle();if(typeof text!=='string'||!text.trim())throw new Error("This DSN is empty. Choose a board file with some content.");
    if(text.length>64*1024*1024)throw new Error("This DSN is too large. The limit is 64 MiB.");
    if(!/\.dsn$/i.test(name))throw new Error("Choose a .dsn board file.");
    inputText=text;job={name};importedNetRules=null;pendingRuleReuse=null;logs.length=0;history=[];
    return launch('inspect',getSettings());
  }
  async function request(path,options={}) {
    const [endpoint,query='']=path.split('?'),params=new URLSearchParams(query);
    let data=options.body;if(typeof data==='string'&&endpoint!=='/api/upload'){try{data=JSON.parse(data);}catch{throw new Error("These settings couldn’t be read. Check them and try again.");}}
    if(endpoint==='/api/state')return state();
    if(endpoint==='/api/run-report'){if(!job?.runReport)throw new Error("There isn’t a run report yet.");return structuredClone(job.runReport);}
    if(endpoint==='/api/board'){if(!preview)throw new Error("The board preview is still loading.");return preview;}
    if(endpoint==='/api/raw'){if(!board)throw new Error("The board is still loading.");return structuredClone(board);}
    if(endpoint==='/api/board-scale') {
      const method=String(options.method||'GET').toUpperCase();
      if(method==='GET'){if(!board||!job)throw new Error('Load a board before choosing its scale.');return {jobId:job.id,...structuredClone(board.boardScale)};}
      if(method!=='POST')throw new Error('Board scale was not applied. Reopen Board scale and try again.');
      requireIdle();requireRuleDecision();
      if(!board||!job||!inputText)throw new Error('Load a board before choosing its scale.');
      if(typeof data?.jobId!=='string'||data.jobId!==job.id)throw new Error('The board changed. Reopen Board scale and check its size again.');
      if(!['auto','declared','easyeda-standard'].includes(data.profile))throw new Error('Choose Automatic, DSN units or EasyEDA Standard for this board.');
      if(data.profile==='easyeda-standard'&&board.units.name!=='mil')throw new Error('EasyEDA Standard scale needs a file declared in mil. Choose DSN units for this board.');
      if(data.profile===board.boardScale.selectedProfile)return state();
      log('Updating the board measurements and keeping the current checked routing.');
      return launch('board-scale',getSettings(job.settings),data.profile);
    }
    if(endpoint==='/api/demo')return importText(globalThis.RAMEN_DEMO_DSN,'RamenRouter-demo.dsn');
    if(endpoint==='/api/upload') {
      let text;if(typeof data==='string')text=data;else if(data instanceof Blob)text=await data.text();else if(data instanceof ArrayBuffer||ArrayBuffer.isView(data))text=new TextDecoder().decode(data);else throw new Error('Choose a DSN file.');
      return importText(text,params.get('name')||'board.dsn');
    }
    if(endpoint==='/api/reuse-routing-rules') {
      if(String(options.method||'GET').toUpperCase()!=='POST')throw new Error("The previous rules weren’t applied. Choose Reuse previous rules in the routing rules prompt to try again.");
      requireIdle();
      if(!job||!board||!pendingRuleReuse||data?.jobId!==job.id||data?.proposalId!==pendingRuleReuse.id||pendingRuleReuse.jobId!==job.id)throw new Error("The board or routing-rule choice changed. Check the current board again.");
      if(typeof data.reuse!=='boolean')throw new Error("Choose whether to keep the last board’s routing rules.");
      if(!data.reuse){pendingRuleReuse=null;job.previousRulesProposal=null;job.ruleError=null;rememberRuleProfile();log("Using this board’s own routing rules.");notify();return state();}
      log("Keeping the last board’s net routing rules. This board’s imported traces and vias are kept too.");
      return launch('layer-rules',getSettings(job.settings),pendingRuleReuse.changes);
    }
    if(endpoint==='/api/routing-rules'||endpoint==='/api/net-layers') {
      requireIdle();
      if(!inputText||!board||!job)throw new Error('Load a board before choosing routing rules.');
      const method=String(options.method||'GET').toUpperCase();
      if(method==='GET')return netLayerSettings(board);
      if(method!=='POST')throw new Error("Routing rules weren’t applied. Open Routing rules and apply your changes again.");
      requireRuleDecision();
      if(typeof data?.jobId!=='string'||data.jobId!==job.id)throw new Error("The board changed. Check its routing rules again.");
      if(!Array.isArray(data.changes))throw new Error('Choose the nets and their routing rules.');
      const settings=netLayerSettings(board),nets=new Map(settings.nets.map(net=>[net.id,net]));
      const layerIds=new Set(settings.layers.map(layer=>layer.id)),seen=new Set();
      for(const change of data.changes) {
        if(!change||!Number.isInteger(change.netId)||!nets.has(change.netId))throw new Error("One of these nets isn’t on this board. Reopen Routing rules and check your selection.");
        if(seen.has(change.netId))throw new Error("A net is listed more than once. Keep one set of changes for each net.");
        seen.add(change.netId);
        const hasLayers=Object.prototype.hasOwnProperty.call(change,'layers'),hasShort=Object.prototype.hasOwnProperty.call(change,'preferShort');
        if(!hasLayers&&!hasShort)throw new Error('Choose a routing rule to change.');
        if(hasShort&&typeof change.preferShort!=='boolean')throw new Error("Switch the shorter-route preference on or off.");
        if(hasLayers) {
          if(!Array.isArray(change.layers)||!change.layers.length)throw new Error('Every net needs at least one allowed layer.');
          if(change.layers.some(layer=>!Number.isInteger(layer)||!layerIds.has(layer)))throw new Error("Choose copper layers that are on this board.");
          if(new Set(change.layers).size!==change.layers.length)throw new Error("A layer is listed twice. Keep one entry for each allowed layer.");
        }
      }
      const changes=data.changes.filter(change=>{const current=nets.get(change.netId);return (Object.prototype.hasOwnProperty.call(change,'layers')&&(current.allowedLayers.length!==change.layers.length||current.allowedLayers.some(layer=>!change.layers.includes(layer))))||
        (Object.prototype.hasOwnProperty.call(change,'preferShort')&&current.preferShort!==change.preferShort);}).map(change=>({netId:change.netId,
          ...(Object.prototype.hasOwnProperty.call(change,'layers')?{layers:change.layers}:{}),
          ...(Object.prototype.hasOwnProperty.call(change,'preferShort')?{preferShort:change.preferShort}:{})}));
      if(!changes.length)return state();
      log("Updating routing rules and returning to the imported traces and vias.");
      return launch('layer-rules',getSettings(job.settings),changes);
    }
    if(endpoint==='/api/run') {
      requireIdle();requireRuleDecision();if(!inputText)throw new Error('Load a board first.');const settings=getSettings(data||{});logs.length=0;
      log(job?.routingCleared?"Starting routing from the cleared board. Keeping your trace widths.":settings.reworkExistingRoutes?"Starting routing. Imported traces and vias can be rerouted; components, protected copper and trace widths stay fixed.":"Starting routing. Keeping your imported copper and trace widths.");
      if(settings.viaInPad)log("Vias in SMD pads are allowed for this run.");
      if(settings.joinZoneNets&&job?.zoneNets?.length)log("Leaving "+job.zoneNets.join(', ')+" to "+(job.zoneNets.length===1?"its":"their")+" copper zones: pads and vias inside a zone outline count as joined. Refill the zones in your PCB editor and check that every pad connects.");
      if(settings.benchmarkMode)log("Benchmark mode is on. Difficult pad rows try a fixed number of fanout options instead of stopping at a time cutoff.");
      if(settings.preferredDirections)log("Alternating directions are on: vertical on the first copper layer, then horizontal, and so on. Nets marked for shorter routes still prioritise length.");
      return launch('run',settings);
    }
    if(endpoint==='/api/extend'){
      if(String(options.method||'GET').toUpperCase()!=='POST')throw new Error("More time wasn’t added. Use Extend time to try again.");
      if(!job||!routingOperations.has(job.operation)||!worker||!['pausing','paused'].includes(job.state)||job.pauseReason==='attempts')throw new Error("This run isn’t paused for more time.");
      if(typeof data?.jobId!=='string'||data.jobId!==job.id)throw new Error("The run changed. Check the current run before adding more time.");
      if(data.budgetGeneration!==undefined&&data.budgetGeneration!==job.budgetGeneration)throw new Error('The pause changed. Check the current run before adding more time.');
      const minutes=data.timeoutMinutes;
      if(!Number.isInteger(minutes)||minutes<1||minutes>1440)throw new Error("Choose a whole number from 1 to 1,440 minutes to add.");
      const now=Date.now();
      if(job.runReport&&job.benchmarkPauseReceivedAt!==null&&job.benchmarkPauseReceivedAt!==undefined)job.runReport.timing={...job.runReport.timing,pausedMs:job.runReport.timing.pausedMs+Math.max(0,performance.now()-job.benchmarkPauseReceivedAt)};
      job.benchmarkPauseReceivedAt=null;
      if(job.pausedAt){job.pausedDurationMs+=now-job.pausedAt;job.pausedAt=null;}
      job.showingBest=false;
      job.budgetGeneration++;job.deadlineAt=now+minutes*60000;job.state=job.resumeState==='starting'?'starting':'running';job.resumeState=null;job.pauseReason=null;
      worker.postMessage({type:'extend-budget',generation:job.budgetGeneration,deadlineAt:job.deadlineAt});
      armBudgetTimer(serial);log('Added '+minutes+" minutes. Picking up from where this run paused.");notify();return state();
    }
    if(endpoint==='/api/extend-attempts'){
      if(String(options.method||'GET').toUpperCase()!=='POST')throw new Error('Use Add attempts to continue this run.');
      if(!job||job.operation!=='run'||!worker||job.state!=='paused'||job.pauseReason!=='attempts')throw new Error('This run is not waiting for more routing attempts.');
      if(data?.jobId!==job.id||typeof data.continuationRequestId!=='string'||data.continuationRequestId!==job.continuationRequestId)throw new Error('The pause changed. Check the current run before adding attempts.');
      const attempts=data.extraAttempts,minutes=data.timeoutMinutes;
      if(!Number.isInteger(attempts)||attempts<1||attempts>100)throw new Error('Choose a whole number from 1 to 100 attempts to add.');
      if(minutes!==undefined&&(!Number.isInteger(minutes)||minutes<1||minutes>1440))throw new Error('Choose a whole number from 1 to 1,440 extra minutes.');
      const now=Date.now(),budgetLeft=Math.max(0,job.deadlineAt-(job.pausedAt||now)),requestId=job.continuationRequestId;
      if(job.runReport&&job.benchmarkPauseReceivedAt!==null&&job.benchmarkPauseReceivedAt!==undefined)job.runReport.timing={...job.runReport.timing,pausedMs:job.runReport.timing.pausedMs+Math.max(0,performance.now()-job.benchmarkPauseReceivedAt)};
      job.benchmarkPauseReceivedAt=null;if(job.pausedAt){job.pausedDurationMs+=now-job.pausedAt;job.pausedAt=null;}
      job.extendedAttempts=true;if(job.runReport)job.runReport={...job.runReport,protocol:'normal-v1',workloadFingerprint:null,settings:{...job.runReport.settings,benchmarkMode:false}};
      job.showingBest=false;
      job.budgetGeneration++;job.deadlineAt=now+budgetLeft+(minutes||0)*60000;job.state='running';job.resumeState=null;job.pauseReason=null;job.continuationRequestId=null;
      worker.postMessage({type:'extend-attempts',requestId,extraAttempts:attempts,extraTimeMs:(minutes||0)*60000,generation:job.budgetGeneration,deadlineAt:job.deadlineAt});
      armBudgetTimer(serial);log('Added '+attempts+' routing attempts. Continuing this run with its current work and best result.');notify();return state();
    }
    if(endpoint==='/api/refine-best'||endpoint==='/api/flexible-finish'){
      if(String(options.method||'GET').toUpperCase()!=='POST')throw new Error('Choose a current best result action to continue.');
      requireRuleDecision();
      if(!job||data?.jobId!==job.id)throw new Error('The board changed. Check the current best result and try again.');
      if(active.has(job.state)&&!['pausing','paused'].includes(job.state))throw new Error('Pause or stop the current step before working on the best result.');
      if(!bestChecked?.board||!bestChecked.stats?.drcChecked||!bestChecked.stats?.widthRulesChecked)throw new Error('There is no checked result to work on yet.');
      if(data.continuationRequestId!==undefined&&data.continuationRequestId!==job.continuationRequestId)throw new Error('The pause changed. Choose the current best result again.');
      if(data.budgetGeneration!==undefined&&data.budgetGeneration!==job.budgetGeneration)throw new Error('The pause changed. Choose the current best result again.');
      const flexible=endpoint==='/api/flexible-finish';
      const remainingLinks=bestChecked.stats.remainingPadLinks??hostGeometry.connectivity(bestChecked.board,{airwires:false}).components.reduce((sum,component)=>sum+Math.max(0,component.groups.filter(group=>group.pads?.length).length-1),0);
      if(flexible&&(!Number.isInteger(remainingLinks)||remainingLinks<1||remainingLinks>4))throw new Error('Flexible finishing works on one to four remaining pad connections.');
      if(flexible&&typeof createRamenFlexibleFinisher!=='function')throw new Error('Flexible finishing is not available in this copy. Keep the app files together and reopen it.');
      const settings=getSettings({...job.settings,viaInPad:!!bestChecked.board.viaAtSmd,refinementMode:flexible?'flexible':'refine'});
      log(flexible?'Trying flexible finishing on the best checked result.':'Refining the best checked result.');
      return launch(flexible?'flexible-finish':'refine-best',settings);
    }
    if(endpoint==='/api/clear-routing') {
      if(String(options.method||'GET').toUpperCase()!=='POST')throw new Error("Routing wasn’t cleared. Use Clear routing & start over and confirm to try again.");
      requireIdle();requireRuleDecision();
      if(!inputText||!board||!job)throw new Error('Load a board before clearing its routing.');
      if(typeof data?.jobId!=='string'||data.jobId!==job.id)throw new Error("The board changed. Check it and confirm clearing again.");
      if(!board.traces.length&&!board.vias.length)throw new Error("There are no traces or routing vias to clear on this board.");
      log("Clearing every trace and routing via, including fixed and protected ones.");
      return launch('clear',getSettings(job.settings));
    }
    if(endpoint==='/api/history-use') {
      if(String(options.method||'GET').toUpperCase()!=='POST')throw new Error("Choose an earlier result to use.");
      requireIdle();requireRuleDecision();
      const item=history.find(entry=>entry.id===data?.id);if(!item||!job)throw new Error("That earlier result isn’t available any more.");
      const r=item.result;board=r.board;preview=r.preview;exports=r.exports;bestChecked={...r,fromInput:false};
      job.stats={...r.stats};job.advice=r.advice||{items:[]};job.routingSummary=routingSummary(board);updateLayerRules();job.hasOutput=true;
      job.bestResult={available:true,unrouted:r.stats.unrouted,remainingPadLinks:r.stats.remainingPadLinks,traceCount:r.stats.traceCount,viaCount:r.stats.viaCount,fromInput:false};
      job.revision++;log("Showing an earlier result: "+r.stats.unrouted+" connections left, "+r.stats.viaCount+" vias. Exports now use this result.");
      notify();return state();
    }
    if(endpoint==='/api/net-routing') {
      if(String(options.method||'GET').toUpperCase()!=='POST')throw new Error("The net wasn’t changed. Select it and try again.");
      requireIdle();requireRuleDecision();
      if(!inputText||!board||!job)throw new Error('Load a board before changing a net.');
      if(typeof data?.jobId!=='string'||data.jobId!==job.id)throw new Error("The board changed. Select the net again.");
      if(!['rip-up','fix','unfix'].includes(data.action))throw new Error('Choose rip up, keep fixed or allow rerouting for this net.');
      const net=board.nets.find(item=>item.name===data.net);if(!net)throw new Error("This net isn’t on the board. Select it again.");
      log(data.action==='rip-up'?"Ripping up "+net.name+"’s movable traces and vias.":data.action==='fix'?"Keeping "+net.name+"’s routes fixed.":"Allowing "+net.name+"’s routes to be rerouted.");
      return launch('net-edit',getSettings(job.settings),{net:net.name,action:data.action});
    }
    if(endpoint==='/api/stop') {
      if(!job||!active.has(job.state))return state();
      return stopWithBest(job.stopReason||'stopped',"Stopped.");
    }
    if(endpoint==='/api/download') {
      const type=params.get('type')||'ses',result=getDownload(type);
      return {blob:result.blob,disposition:'attachment; filename="'+result.filename+'"'};
    }
    if(endpoint==='/api/quit') {kill();serial++;job=null;board=null;preview=null;exports=null;bestChecked=null;clearTransaction=null;ruleTransaction=null;scaleTransaction=null;netTransaction=null;importedNetRules=null;pendingRuleReuse=null;inputText=null;logs.length=0;notify();return state();}
    throw new Error("This action isn’t supported. Reload RamenRouter and try again.");
  }
  function getDownload(type) {
    if(!['ses','dsn','log','report','benchmark'].includes(type))throw new Error("This export type isn’t supported. Choose one of the export options.");
    if(!job)throw new Error("Load a board first.");
    if(type==='benchmark'){if(!job.runReport||active.has(job.state))throw new Error("Finish or stop this run before downloading its benchmark.");return {blob:new Blob([JSON.stringify(benchmark.validateReport(job.runReport),null,2)],{type:'application/json'}),filename:'RamenRouter-'+base.appVersion+'-benchmark.json'};}
    // While routing runs or waits, the latest checked best is complete and
    // safe to save: every checkpoint has passed the full rule check.
    const bestSoFar=type!=='log'&&active.has(job.state)&&routingOperations.has(job.operation)&&!!bestChecked?.exports&&!bestChecked.fromInput;
    if(type!=='log'&&!bestSoFar&&(!exports||active.has(job.state)))throw new Error("There isn’t a checked route ready to export yet.");
    const text=type==='log'?logs.join('\n')+'\n':(bestSoFar?bestChecked.exports:exports)[type];
    const stem=job.name.replace(/\.dsn$/i,'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_');
    const filename=stem+(type==='log'?'-routing.log':bestSoFar?(type==='report'?'-best-so-far-checks.json':'-best-so-far.'+type):type==='report'?'-checks.json':job.routingCleared&&job.state==='ready'?'-unrouted.'+type:'-routed.'+type);
    return {blob:new Blob([text],{type:type==='report'?'application/json':'text/plain;charset=utf-8'}),filename};
  }
  function download(type) {
    const {blob,filename}=getDownload(type),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);return filename;
  }
  globalThis.RamenNative={request,download,setBenchmarkEnvironment(value){if(typeof value?.animationEnabled!=='boolean')return;benchmarkEnvironment={animationEnabled:value.animationEnabled};if(routingOperations.has(job?.operation)&&active.has(job.state)&&job.benchmarkEnvironment){if(job.benchmarkEnvironment.animationEnabled!==value.animationEnabled)job.benchmarkEnvironment.animationChanged=true;job.benchmarkEnvironment.animationEnabled=value.animationEnabled;if(job.runReport)job.runReport.environment={...job.runReport.environment,...job.benchmarkEnvironment};}},subscribeActivity(fn){activitySubscribers.add(fn);return()=>activitySubscribers.delete(fn);},subscribe(fn){subscribers.add(fn);return()=>subscribers.delete(fn);}};
  window.addEventListener('beforeunload',event=>{if(job&&active.has(job.state)){event.preventDefault();event.returnValue='';}});
})();
