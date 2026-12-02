export class AuthError extends Error {
  constructor(public readonly statusCode: 401 | 403 | 409, message: string) {
    super(message)
    this.name = 'AuthError'
  }
}
