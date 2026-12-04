import type {Ledger,Meta,Simulation} from "../types";
import {parseTrj} from "./trj";
async function readJson<T>(file:File):Promise<T>{return JSON.parse(await file.text()) as T;}
export async function loadSimulation(trj:File,metaFile:File,ledgerFile:File):Promise<Simulation>{
  const [meta,ledger,buffer]=await Promise.all([readJson<Meta>(metaFile),readJson<Ledger>(ledgerFile),trj.arrayBuffer()]);
  if(meta.format!=="TRJX") throw new Error(`Metadata anger ${meta.format}; endast main_simulator TRJX stöds.`);
  if(ledger.schema!=="satellitic.ledger_topology") throw new Error("Okänt ledger-schema. Förväntade satellitic.ledger_topology.");
  if(!Array.isArray(ledger.particles)) throw new Error("Ledger saknar particles-array.");
  const trajectory=parseTrj(buffer,meta);
  if(ledger.particles.length!==trajectory.particleCount) throw new Error("Antalet partiklar i ledger och trajectory matchar inte.");
  return {meta,ledger,trajectory};
}
