import type { EffectControllerFactory } from '../types'
import { createWebGLEffectFactory, installShaderDiagnostics } from './controller'

export async function loadEffect(): Promise<EffectControllerFactory> {
  const THREE = await import('three')
  return createWebGLEffectFactory(({ canvas, resources, size }) => {
    const renderer = resources.ownRenderer(new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false }))
    const diagnostics = installShaderDiagnostics(renderer)
    renderer.setPixelRatio(size.dpr)
    renderer.setSize(size.width, size.height, false)
    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    const geometry = resources.ownGeometry(new THREE.PlaneGeometry(2, 2))
    const uniforms = { uTime: { value: 0 }, uAspect: { value: size.width / size.height } }
    const material = resources.ownMaterial(new THREE.ShaderMaterial({
      transparent: true,
      uniforms,
      vertexShader: 'void main(){gl_Position=vec4(position,1.0);}',
      fragmentShader: 'uniform float uTime; uniform float uAspect; void main(){vec2 p=gl_FragCoord.xy/vec2(900.0*uAspect,900.0); float w=.5+.5*sin(uTime+p.x*5.0+p.y*3.0); gl_FragColor=vec4(mix(vec3(.12,.28,.7),vec3(.67,.25,.8),w),.72);}',
    }))
    scene.add(new THREE.Mesh(geometry, material))
    diagnostics.compile(scene, camera)
    return {
      render(timestamp) {
        uniforms.uTime.value = timestamp * 0.00035
        renderer.render(scene, camera)
        diagnostics.assertHealthy()
      },
      resize(next) {
        uniforms.uAspect.value = next.width / next.height
        renderer.setPixelRatio(next.dpr)
        renderer.setSize(next.width, next.height, false)
      },
    }
  }, { performanceTier: 3 })
}
