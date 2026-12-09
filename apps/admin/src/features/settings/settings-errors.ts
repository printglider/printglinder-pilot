import type { ApiErrorCode } from '@/lib/api/client';
import { commonErrorMessage, ERROR_TEXT, type ErrorText } from '@/lib/api/error-messages';

/** PATCH …/locations/:id: the location in the path is gone (or of another shop, the same 404, D-053). */
export function updateLocationError(code: ApiErrorCode<'updateLocation'> | ApiErrorCode<'createLocation'>): ErrorText {
  switch (code) {
    case 'LOCATION_NOT_FOUND':
      return ERROR_TEXT.locationNotFound;
    default:
      return commonErrorMessage(code);
  }
}
