import { describe, expect, it } from 'vitest'

import { resolveSafeRedirect } from './redirect'

describe('safe authentication redirect', () => {
  it.each([
    ['/projects?tab=mine#latest', '/projects?tab=mine#latest'],
    ['/', '/'],
  ])('accepts a complete same-origin path: %s', (candidate, expected) => {
    expect(resolveSafeRedirect(candidate, 'https://app.example.test')).toBe(expected)
  })

  it.each([
    undefined,
    '',
    'projects',
    '//evil.example.test',
    'https://evil.example.test/projects',
    '/login',
    '/login?redirect=/projects',
    '/%6Cogin',
    '/workspace/../login',
    '/oauth/callback',
    '/api/auth/oauth/google/callback',
    ['/projects'],
  ])('falls back for an unsafe or looping redirect: %j', (candidate) => {
    expect(resolveSafeRedirect(candidate, 'https://app.example.test')).toBe('/')
  })
})
