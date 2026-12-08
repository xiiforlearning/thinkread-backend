import { json } from 'express';
import { SAMPLE_PHOTO_ROUTE, samplePhotoBody } from './body-limits';

describe('the larger body of the sample photo route', () => {
  it('is not registered under the name Nest looks for, or every other route loses its body', () => {
    // What Nest checks before adding its own parser (ExpressAdapter.registerParserMiddleware).
    expect(json().name).toBe('jsonParser');
    expect(samplePhotoBody().name).not.toBe('jsonParser');
  });

  it('covers the transcribe route only', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(SAMPLE_PHOTO_ROUTE.test(`/admin/students/${id}/samples/transcribe`)).toBe(true);
    expect(SAMPLE_PHOTO_ROUTE.test(`/admin/students/${id}/samples`)).toBe(false);
    expect(SAMPLE_PHOTO_ROUTE.test(`/admin/students/${id}/samples/transcribe/more`)).toBe(false);
    expect(SAMPLE_PHOTO_ROUTE.test('/me/reports')).toBe(false);
  });
});
