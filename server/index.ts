import express from "express";
import cors from "cors";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
const app=express();const port=Number(process.env.PORT??4174);
const dataDir=path.resolve(process.env.SATELLITIC_DATA_DIR??"./simulations");
fs.mkdirSync(dataDir,{recursive:true});
app.use(cors());app.use(express.json());
const upload=multer({dest:path.join(dataDir,".uploads"),limits:{fileSize:2*1024*1024*1024}});
app.get("/api/health",(_req,res)=>res.json({ok:true,service:"satellitic-visualizer",dataDir}));
app.get("/api/simulations",(_req,res)=>{const files=fs.readdirSync(dataDir).filter(f=>f.endsWith(".trj"));res.json(files.map(f=>({name:f,meta:f.replace(/\.trj$/,".meta.json"),ledger:f.replace(/\.trj$/,".ledger.json")})));});
app.get("/api/files/:name",(req,res)=>{
 const name=path.basename(req.params.name);
 if(name!==req.params.name)return res.status(400).json({error:"Invalid filename"});
 const full=path.join(dataDir,name);
 if(!fs.existsSync(full)||!fs.statSync(full).isFile())return res.status(404).json({error:"File not found"});
 res.sendFile(full);
});
app.post("/api/upload",upload.fields([{name:"trajectory",maxCount:1},{name:"metadata",maxCount:1},{name:"ledger",maxCount:1}]),(req,res)=>{
 const f=req.files as Record<string,Express.Multer.File[]>|undefined;
 if(!f?.trajectory?.[0]||!f.metadata?.[0]||!f.ledger?.[0])return res.status(400).json({error:"Alla tre filer krävs."});
 const base=path.basename(f.trajectory[0].originalname).replace(/\.trj$/i,"");
 const pairs=[["trajectory",`${base}.trj`],["metadata",`${base}.meta.json`],["ledger",`${base}.ledger.json`]] as const;
 for(const [key,name] of pairs){const file=f[key][0];fs.renameSync(file.path,path.join(dataDir,name));}
 res.json({ok:true,name:base});
});
app.listen(port,"0.0.0.0",()=>console.log(`Satellitic Visualizer API listening on http://0.0.0.0:${port}`));
