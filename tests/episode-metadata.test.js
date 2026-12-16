import test from "node:test";
import assert from "node:assert/strict";
import handler,{normalizeAniZip} from "../api/episode-metadata.js";
test("AniZip maps numbered regular episodes, English titles and secure artwork, not specials",()=>{
 const data={episodes:{"1":{title:{en:"I'm Luffy!",ja:"タイトル"},image:"https://example.org/e1.jpg"},"S1":{title:{en:"Special"}},"101":{title:{en:"Next arc"},image:"http://invalid.example"}}};
 assert.deepEqual(normalizeAniZip(data,1),[{number:1,title:"I'm Luffy!",image:"https://example.org/e1.jpg",aired:null}]);
 assert.deepEqual(normalizeAniZip(data,2),[{number:101,title:"Next arc",image:null,aired:null}]);
});
test("episode metadata merges artwork and Jikan filler classification",async()=>{
 const original=globalThis.fetch;
 try{
  globalThis.fetch=async url=>({ok:true,json:async()=>String(url).includes("ani.zip")?{episodes:{"1":{title:{en:"Episode title"},image:"https://example.org/1.jpg"}}}:{data:[{mal_id:1,title:"Alternate title",filler:true,recap:false}]}});
  const res={setHeader(){},status(n){this.statusCode=n;return this},json(data){this.data=data;return this}};
  await handler({method:"GET",query:{anilist:"21",id:"21",page:"1"}},res);
  assert.equal(res.statusCode,200);assert.equal(res.data.episodes[0].title,"Episode title");assert.equal(res.data.episodes[0].image,"https://example.org/1.jpg");assert.equal(res.data.episodes[0].filler,true);
 }finally{globalThis.fetch=original}
});
test("filler=1 returns only filler/recap flags for one Jikan page and tolerates an empty page",async()=>{
 const original=globalThis.fetch;
 try{
  const call=async query=>{const res={headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.statusCode=n;return this},json(data){this.data=data;return this}};await handler({method:"GET",query},res);return res};
  globalThis.fetch=async()=>({ok:true,json:async()=>({data:[{mal_id:54,title:"x",filler:true,recap:false},{mal_id:55,filler:false,recap:true},{mal_id:56,filler:false,recap:false}]})});
  let res=await call({filler:"1",id:"7771",page:"1"});
  assert.equal(res.statusCode,200);assert.deepEqual(res.data.episodes,[{number:54,filler:true,recap:false},{number:55,filler:false,recap:true}]);
  assert.match(res.headers["Cache-Control"],/s-maxage=43200/);
  globalThis.fetch=async()=>({ok:true,json:async()=>({data:[{mal_id:1,filler:false,recap:false}]})});
  res=await call({filler:"1",id:"7772",page:"1"});
  assert.equal(res.statusCode,200);assert.deepEqual(res.data.episodes,[]);
  globalThis.fetch=async()=>{throw new Error("down")};
  res=await call({filler:"1",id:"7773",page:"1"});
  assert.equal(res.statusCode,503);
  res=await call({filler:"1",id:"0",page:"1"});
  assert.equal(res.statusCode,400);
 }finally{globalThis.fetch=original}
});
