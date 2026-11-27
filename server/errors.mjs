export class HttpError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = message => new HttpError(400, 'invalid_request', message);
export const notFound = resource => new HttpError(404, 'not_found', resource + ' was not found.');
