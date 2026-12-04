import {create} from "zustand";
import type {Simulation} from "./types";
type State={simulation:Simulation|null; frame:number; selected:number|null; playing:boolean; speed:number; setSimulation:(s:Simulation)=>void; setFrame:(n:number)=>void; select:(n:number|null)=>void; setPlaying:(v:boolean)=>void; setSpeed:(v:number)=>void};
export const useStore=create<State>((set)=>({simulation:null,frame:0,selected:null,playing:false,speed:1,
 setSimulation:(simulation)=>set({simulation,frame:0,selected:null,playing:false}),
 setFrame:(frame)=>set({frame}),select:(selected)=>set({selected}),setPlaying:(playing)=>set({playing}),setSpeed:(speed)=>set({speed})}));
