import { BlobError, BlobPreconditionFailedError, get, put } from '@vercel/blob'
import { handleBlobRoom, type BlobStore } from '../server/blob-room.ts'

/** The SDK authenticates server-side against the project's linked private store. */
export function privateStore(sdk = { get, put }, deadline?: AbortSignal): BlobStore {
  const options = deadline ? { abortSignal: deadline } : {}
  return {
    async get(path) {
      const result = await sdk.get(path, { access: 'private', useCache: false, ...options })
      if (!result) return null
      if (result.statusCode !== 200) throw new Error('Unexpected storage response')
      return { text: await new Response(result.stream).text(), etag: result.blob.etag }
    },
    async put(path, text, ifMatch, ttlDays) {
      try {
        await sdk.put(path, text, {
          access: 'private',
          addRandomSuffix: false,
          contentType: 'application/json',
          ttlDays,
          ...options,
          ...(ifMatch === null ? { allowOverwrite: false } : { ifMatch }),
        })
        return true
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) return false
        // The SDK can report a create-only collision as a generic BlobError.
        if (ifMatch === null && error instanceof BlobError && /already exists/i.test(error.message))
          return false
        throw error
      }
    },
  }
}

export default {
  async fetch(request: Request) {
    // Only Vercel's platform-supplied address is trusted by this entry point.
    const ip = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()
    // All storage operations share a deadline below the function's 10 s limit.
    const store = privateStore({ get, put }, AbortSignal.timeout(8_000))
    return handleBlobRoom(request, store, ip)
  },
}
