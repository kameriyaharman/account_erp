import type { CSSProperties } from 'react'

/** Invoice colour themes. c1 = headings and table head, c2 = accents, c3 = light tint. */
export const THEMES = {
  navy: { label: 'Navy', c1: '#0d2d57', c2: '#127a6e', c3: '#effaf8' },
  teal: { label: 'Teal', c1: '#0f5e56', c2: '#14b8a6', c3: '#f0fdfa' },
  royal: { label: 'Royal blue', c1: '#1e3a8a', c2: '#2563eb', c3: '#eff6ff' },
  maroon: { label: 'Maroon', c1: '#6b1d2a', c2: '#b4374b', c3: '#fdf2f4' },
  green: { label: 'Green', c1: '#14532d', c2: '#16a34a', c3: '#f0fdf4' },
  orange: { label: 'Orange', c1: '#7c2d12', c2: '#ea580c', c3: '#fff7ed' },
  purple: { label: 'Purple', c1: '#3b0764', c2: '#7c3aed', c3: '#f5f3ff' },
  charcoal: { label: 'Black & white', c1: '#1f2937', c2: '#4b5563', c3: '#f3f4f6' },
} as const
export type ThemeKey = keyof typeof THEMES

export const themeVars = (key?: string | null) => {
  const t = THEMES[(key as ThemeKey) ?? 'navy'] ?? THEMES.navy
  return { '--inv1': t.c1, '--inv2': t.c2, '--inv3': t.c3 } as CSSProperties
}

/** Reads an image file and shrinks it so it stays small (logo, signature). */
export function imageToDataUrl(file: File, maxW = 480, maxH = 240): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const k = Math.min(1, maxW / img.width, maxH / img.height)
      const c = document.createElement('canvas')
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(img.src)
      resolve(c.toDataURL('image/png'))
    }
    img.onerror = () => reject(new Error('This file is not a picture. Please choose a PNG or JPG.'))
    img.src = URL.createObjectURL(file)
  })
}
