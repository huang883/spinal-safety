import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'
import { createRequire } from 'node:module'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
const resolve = createRequire(import.meta.url).resolve
function localAssets(): Plugin {
  return { name:'spine-local-assets', config(config) {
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
    // A square favicon embeds the untouched portrait WebP. "meet" adds space, never crops.
    const logo=readFileSync(new URL('./src/assets/logo.webp',import.meta.url)).toString('base64')
    writeFileSync(join(publicDir,'brand-icon.svg'),
      `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" fill="white"/><image width="64" height="64" preserveAspectRatio="xMidYMid meet" href="data:image/webp;base64,${logo}"/></svg>`)
    return {publicDir}
  }}
}
export default defineConfig({ plugins:[localAssets(),react(),cloudflare({inspectorPort:false})], server:{strictPort:true} })
