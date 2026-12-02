import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'
import { createRequire } from 'node:module'
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
const resolve = createRequire(import.meta.url).resolve
function sameOriginPose(): Plugin {
  return { name:'spine-pinned-pose', config(config,{command}) {
    // The old CDN files are byte-identical to the pinned npm package. Copy at build/dev, not to Git.
    const source=dirname(resolve('@mediapipe/pose/package.json'))
    const publicDir=join(config.root??process.cwd(),'.local-assets')
    const target=join(publicDir,'vendor','mediapipe-pose')
    mkdirSync(target,{recursive:true})
    for(const file of ['pose.js','pose_web.binarypb','pose_landmark_full.tflite','pose_landmark_lite.tflite',
      'pose_solution_packed_assets.data','pose_solution_packed_assets_loader.js','pose_solution_simd_wasm_bin.data',
      'pose_solution_simd_wasm_bin.js','pose_solution_simd_wasm_bin.wasm','pose_solution_wasm_bin.js','pose_solution_wasm_bin.wasm']){
      copyFileSync(join(source,file),join(target,file))
    }
    return {publicDir}
  }}
}
export default defineConfig({ plugins:[sameOriginPose(),react(),cloudflare({inspectorPort:false})], server:{strictPort:true} })
