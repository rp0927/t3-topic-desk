import type {NativeReading} from "./NativeTranscript";
import type {NativeComposerProps} from "./NativeComposer";

type SurfaceHooks = {
  call:(method:string,params:Record<string,unknown>)=>Promise<unknown>;
  history:(value:NativeReading|null)=>void;
  composer:(value:NativeComposerProps|null)=>void;
};
export function mountSurface(
  host:HTMLElement, template:string, styles:string, hooks:SurfaceHooks,
):{dispose:()=>void;close:()=>boolean;refresh:()=>boolean;focus:()=>void};
