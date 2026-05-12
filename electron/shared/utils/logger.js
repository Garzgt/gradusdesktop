const isDev = process.env.NODE_ENV === 'development'

export const logger = {
  info:  (...args) => isDev && console.log('[INFO]',  ...args),
  warn:  (...args) => console.warn('[WARN]',  ...args),
  error: (...args) => console.error('[ERROR]', ...args),
  debug: (...args) => isDev && console.debug('[DEBUG]', ...args),
}
