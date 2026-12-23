import test from 'node:test';
import assert from 'node:assert/strict';
import {
  limits,addDays,buildItinerary,findCities,loadTripWeather,seasonalEstimate,
  recommendPacking,summarizeVisit,availableGarments,weatherNeeds
} from '../js/trip-planner.mjs';
const today='2026-12-23';
const paris={id:1,name:'פריז',country:'צרפת',countryCode:'FR',latitude:48.85,longitude:2.35};
const rome={id:2,name:'רומא',country:'איטליה',countryCode:'IT',latitude:41.9,longitude:12.5};
const item=(id,category,description,extra={})=>({
  id,category,description,available:true,image:'wardrobe/'+category+'/'+id+'.jpg',...extra
});
const closet={items:[
  ...Array.from({length:7},(_,i)=>item('shirt-'+i,'shirts',i===0?'navy':'pink')),
  item('long-1','pants','long navy'),item('long-2','pants','long beige'),
  item('short-1','pants','shorts light blue'),item('short-2','pants','shorts orange'),
  item('sweater-1','sweaters','gray sweater'),item('sweater-2','sweaters','sweater'),
  item('coat-1','coats','blue fur lined'),item('coat-2','coats','red fur lined',{available:false}),
  item('coat-3','coats','black nylon windbreaker'),item('shoe-1','shoes','tan hiking boots'),
  item('shoe-2','shoes','black mesh'),item('hat-1','accessories','beanie'),
  item('umbrella-1','accessories','umbrella')
]};
const hot={min:20,max:33,feelsMin:20,feelsMax:35,wind:12,rain:0,snow:0,wet:false,snowy:false,source:'forecast'};
const cold={min:2,max:9,feelsMin:-3,feelsMax:5,wind:42,rain:3,snow:0,wet:true,snowy:false,source:'forecast'};
const mild={min:12,max:21,feelsMin:11,feelsMax:21,wind:18,rain:0,snow:0,wet:false,snowy:false,source:'forecast'};
const visit=(weather)=>({weather});
function daily(start,days,values=mild){
 const time=Array.from({length:days},(_,i)=>addDays(start,i));
 const names=['temperature_2m_min','temperature_2m_max','apparent_temperature_min',
 'apparent_temperature_max','precipitation_sum','wind_speed_10m_max','snowfall_sum'];
 const data=[values.min,values.max,values.feelsMin,values.feelsMax,values.rain,values.wind,values.snow];
 return {daily:{time,...Object.fromEntries(names.map((k,i)=>[k,time.map(()=>data[i])]))}};
}
const historical=daily('2021-01-01',1826,mild);
test('civil date validation and consecutive stops across year, leap and DST',()=>{
 assert.equal(addDays('2028-02-28',1),'2028-02-29');
 assert.equal(addDays('2028-03-26',1),'2028-03-27');
 assert.throws(()=>addDays('2026-02-29',1));
 const trip=buildItinerary('2026-12-30',[{place:paris,days:3},{place:rome,days:4},{place:paris,days:1}],today);
 assert.equal(trip.total,8); assert.equal(trip.end,'2027-01-06');
 assert.equal(trip.visits[1].start,'2027-01-02');
 assert.equal(trip.visits[2].start,'2027-01-06');
 assert.equal(new Set(trip.visits.flatMap(v=>v.dates)).size,8);
});
test('validate empty, past, malformed, fractional, too long and ambiguous destination',()=>{
 const good=[{place:paris,days:1}];
 for(const bad of ['2026-12-22','2026-02-30','2027-1-01','2030-01-01',''])
  assert.throws(()=>buildItinerary(bad,good,today));
 for(const days of [0,-1,1.5,NaN,Infinity,91,'1'])
  assert.throws(()=>buildItinerary(today,[{place:paris,days}],today));
 assert.throws(()=>buildItinerary(today,[],today));
 assert.throws(()=>buildItinerary(today,[{place:{name:'Paris'},days:1}],today));
 assert.throws(()=>buildItinerary(today,[{place:paris,days:60},{place:rome,days:31}],today));
 assert.throws(()=>buildItinerary(today,Array(limits.stops+1).fill(good[0]),today));
 assert.equal(buildItinerary(today,[{place:paris,days:90}],today).total,90);
});
test('city results are filtered by selected country, deduplicated and validated',async()=>{
 const result=await findCities('Paris','FR',{fetcher:async u=>{
   const parsed=new URL(u);
   assert.equal(parsed.hostname,'geocoding-api.open-meteo.com');
   assert.equal(parsed.searchParams.get('countryCode'),'FR');
   return Response.json({results:[
    {id:1,name:'Paris',country_code:'FR',country:'France',latitude:48.85,longitude:2.35},
    {id:1,name:'Paris duplicate',country_code:'FR',country:'France',latitude:48.85,longitude:2.35},
    {id:2,name:'Paris TX',country_code:'US',country:'US',latitude:33,longitude:-95},
    {id:3,name:'Invalid',country_code:'FR',country:'France',latitude:500,longitude:0}
   ]});
 }});
 assert.equal(result.length,1);assert.equal(result[0].countryCode,'FR');
 await assert.rejects(findCities('P','FR',{fetcher:()=>assert.fail()}));
});
test('historical samples use seasonal window, conservative quantiles and wrap across new year',()=>{
 const samples=[];
 for(let y=2021;y<=2025;y++)for(const day of ['12-29','12-30','12-31','01-01','01-02','01-03','01-04'])
  samples.push({date:y+'-'+day,...(y===2021?cold:mild)});
 const est=seasonalEstimate('2027-01-01',samples);
 assert.equal(est.source,'seasonal');assert.equal(est.samples,35);
 assert.equal(est.feelsMin,-3);assert.equal(est.wind,42);
 assert.equal(est.wet,false); // 20%, below threshold.
 assert.equal(seasonalEstimate('2027-07-01',samples),null);
});
test('forecast and history mix, repeated city fetched once, distant city no forecast',async()=>{
 const trip=buildItinerary('2026-12-26',[{place:paris,days:4},{place:rome,days:2},{place:paris,days:12}],today);
 const calls=[];
 const result=await loadTripWeather(trip,{today,fetcher:async u=>{
  const parsed=new URL(u);calls.push(parsed);
  if(parsed.hostname==='api.open-meteo.com')return Response.json(daily(today,16));
  assert.equal(parsed.searchParams.get('start_date'),'2021-01-01');
  return Response.json(historical);
 }});
 assert.equal(calls.filter(x=>x.hostname==='api.open-meteo.com'&&x.searchParams.get('latitude')==='48.85').length,1);
 assert.equal(calls.filter(x=>x.hostname==='archive-api.open-meteo.com').length,1);
 assert.equal(summarizeVisit(result[0]).source,'forecast');
 assert.equal(summarizeVisit(result[2]).source,'mixed');
 const later=buildItinerary('2027-06-01',[{place:rome,days:3}],today);
 const long=await loadTripWeather(later,{today,fetcher:async u=>{
   assert.match(u,/archive-api/);return Response.json(historical);
 }});
 assert.equal(summarizeVisit(long[0]).source,'seasonal');
});
test('forecast outage uses history, no fabricated data when both providers or data fail',async()=>{
 const trip=buildItinerary(today,[{place:paris,days:2}],today);
 const fallback=await loadTripWeather(trip,{today,fetcher:async u=>
  u.includes('archive-api')?Response.json(historical):new Response('',{status:503})});
 assert.equal(summarizeVisit(fallback[0]).forecastFailed,true);
 await assert.rejects(loadTripWeather(trip,{today,fetcher:async()=>new Response('',{status:503})}),/פריז/);
 await assert.rejects(loadTripWeather(trip,{today,fetcher:async()=>Response.json({daily:{time:[]}})}),/חסרים/);
});
test('hot weather packs shorts, breathable shoes and clean tops; no coat',()=>{
 const p=recommendPacking([visit(Array(4).fill(hot))],closet);
 assert.equal(p.selected.filter(x=>x.role==='חולצות').length,4);
 assert.equal(p.selected.filter(x=>x.role==='מכנסיים קצרים').length,2);
 assert.ok(p.selected.some(x=>x.item.id==='shoe-2'));
 assert.ok(!p.selected.some(x=>x.item.category==='coats'));
 assert.equal(p.missing.find(x=>x.label==='גרביים').count,4);
});
test('cold wet city plus hot city packs shared suitcase, protection gaps and no unavailable coat',()=>{
 const p=recommendPacking([visit(Array(4).fill(cold)),visit(Array(5).fill(hot))],closet);
 const ids=p.selected.map(x=>x.item.id);
 assert.equal(new Set(ids).size,ids.length);
 assert.ok(ids.includes('coat-1'));assert.ok(ids.includes('coat-3'));assert.ok(!ids.includes('coat-2'));
 assert.ok(ids.includes('shoe-1'));assert.ok(ids.includes('shoe-2'));assert.ok(ids.includes('hat-1'));assert.ok(!ids.includes('umbrella-1'));
 assert.ok(p.missing.some(x=>x.label==='מעיל גשם מאומת'));
 assert.equal(p.missing.find(x=>x.label==='חולצות').count,2);
 assert.ok(p.missing.some(x=>x.label==='שכבות בסיס תרמיות'));
 assert.equal(weatherNeeds(cold).coat,true);
});
test('laundry is peak usage across trip and stops, not duplicate quantities',()=>{
 const visits=[visit(Array(4).fill(cold)),visit(Array(5).fill(hot))];
 const p=recommendPacking(visits,closet,3);
 assert.equal(p.selected.filter(x=>x.role==='חולצות').length,3);
 assert.equal(p.selected.filter(x=>x.role==='מכנסיים ארוכים').length,1);
 assert.equal(p.selected.filter(x=>x.role==='מכנסיים קצרים').length,1);
 assert.equal(p.clean,3);
 assert.equal(p.missing.find(x=>x.label==='תחתונים').count,3);
});
test('unknown protection not inferred; empty wardrobe, explicit waterproof, legacy shorts, duplicate and invalid paths',()=>{
 const empty=recommendPacking([visit([cold])],{items:[]});
 assert.equal(empty.selected.length,0);assert.ok(empty.missing.length>0);
 const c={items:[...closet.items,item('rain-1','coats','waterproof rain shell'),
  item('shoe-3','shoes','waterproof insulated hiking boots'),
  item('incorrect','coats','waterproof',{image:'https://evil.example/x.jpg'}),
  closet.items[0]]};
 const p=recommendPacking([visit([cold])],c);
 assert.ok(p.selected.some(x=>x.item.id==='rain-1'));
 assert.ok(p.selected.some(x=>x.item.id==='shoe-3'));
 assert.ok(!p.missing.some(x=>x.label==='מעיל גשם מאומת'||x.label==='נעליים אטומות למים'));
 assert.equal(availableGarments(c).filter(x=>x.id==='shirt-0').length,1);
 assert.ok(!availableGarments(c).some(x=>x.id==='incorrect'));
 assert.throws(()=>recommendPacking([visit([cold])],{items:null}));
});
