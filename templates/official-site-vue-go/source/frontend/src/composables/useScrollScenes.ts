import { onMounted, onUnmounted, ref } from 'vue'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

gsap.registerPlugin(ScrollTrigger)

const sceneEffects = ['lift', 'arc', 'stack', 'reveal', 'accordion', 'dock'] as const

type SceneEffect = (typeof sceneEffects)[number]

type SceneVars = gsap.TweenVars

const sceneFromVars: Record<SceneEffect, SceneVars> = {
  lift: { autoAlpha: 0, y: 86, scale: 0.94, rotateX: -9 },
  arc: { autoAlpha: 0, x: -92, y: 30, rotate: -4, filter: 'blur(10px)' },
  stack: { autoAlpha: 0, y: 44, scale: 0.86, rotateY: 10 },
  reveal: { autoAlpha: 0, y: 42, scaleY: 0.96, transformOrigin: 'center bottom' },
  accordion: { autoAlpha: 0, y: 36, scaleX: 0.9, transformOrigin: 'left center' },
  dock: { autoAlpha: 0, y: 74, scale: 0.92, filter: 'blur(8px)' },
}

const getSceneEffect = (index: number): SceneEffect => sceneEffects[index % sceneEffects.length]

export function useScrollScenes() {
  const prefersReducedMotion = ref(false)

  onMounted(() => {
    prefersReducedMotion.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (prefersReducedMotion.value) return

    const isCompactViewport = window.matchMedia('(max-width: 700px)').matches

    gsap.fromTo(
      '.hero-panel',
      { autoAlpha: 0, y: 36, scale: 0.96, rotateX: -7 },
      { autoAlpha: 1, y: 0, scale: 1, rotateX: 0, duration: 1.05, ease: 'expo.out', stagger: 0.08 },
    )

    gsap.utils.toArray<HTMLElement>('.snap-section').forEach((section, index) => {
      const animatedItems = section.querySelectorAll<HTMLElement>('[data-animate]')
      const effect = isCompactViewport ? 'lift' : ((section.dataset.effect as SceneEffect) ?? getSceneEffect(index))

      gsap.set(section, { transformPerspective: 1200 })

      gsap.timeline({
        scrollTrigger: {
          trigger: section,
          start: 'top 64%',
          end: 'bottom 36%',
          toggleActions: 'play none none reverse',
          onEnter: () => section.classList.add('is-active'),
          onEnterBack: () => section.classList.add('is-active'),
          onLeave: () => section.classList.remove('is-active'),
          onLeaveBack: () => section.classList.remove('is-active'),
        },
      }).fromTo(
        animatedItems,
        sceneFromVars[effect] ?? { autoAlpha: 0, y: 50, scale: 0.96 },
        {
          autoAlpha: 1,
          x: 0,
          y: 0,
          scale: 1,
          scaleX: 1,
          scaleY: 1,
          rotate: 0,
          rotateX: 0,
          rotateY: 0,
          filter: 'blur(0px)',
          duration: 0.96,
          ease: 'expo.out',
          stagger: 0.1,
        },
      )

      gsap.fromTo(
        section,
        { '--scene-progress': 0 },
        {
          '--scene-progress': 1,
          ease: 'none',
          scrollTrigger: {
            trigger: section,
            start: 'top bottom',
            end: 'bottom top',
            scrub: true,
          },
        },
      )
    })
  })

  onUnmounted(() => {
    ScrollTrigger.getAll().forEach((trigger) => trigger.kill())
  })

  return { prefersReducedMotion }
}
