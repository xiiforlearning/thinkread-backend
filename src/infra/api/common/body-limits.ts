import { json, type RequestHandler } from 'express';

/** `POST /admin/students/:id/samples/transcribe`. */
export const SAMPLE_PHOTO_ROUTE = /^\/admin\/students\/[^/]+\/samples\/transcribe\/?$/;

/**
 * A photo of a class sample comes as base64 in JSON: this one route takes a larger body than
 * the default 100 kb. It parses first, so the default parser leaves the body alone.
 * The wrapper matters: Nest skips its own JSON parser when it finds a middleware named
 * `jsonParser` already registered — handing `json()` to `app.use` directly left every other
 * route without a body.
 */
export function samplePhotoBody(): RequestHandler {
  const parse = json({ limit: '6mb' });
  return function samplePhotoBodyParser(req, res, next): void {
    parse(req, res, next);
  };
}
