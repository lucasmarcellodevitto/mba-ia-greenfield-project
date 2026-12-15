import { DomainException } from '../../common/exceptions/domain.exception';

export class VideoNotFoundException extends DomainException {
  constructor() {
    super('VIDEO_NOT_FOUND', 404, 'Video not found');
  }
}

export class InvalidVideoStatusException extends DomainException {
  constructor() {
    super(
      'INVALID_VIDEO_STATUS',
      409,
      'The video status does not allow this operation',
    );
  }
}

export class UnsupportedFormatException extends DomainException {
  constructor() {
    super(
      'UNSUPPORTED_FORMAT',
      415,
      'Accepted formats: MP4 (.mp4, .m4v), QuickTime (.mov) and WebM (.webm), with a matching content type',
    );
  }
}

export class InvalidUploadPartsException extends DomainException {
  constructor() {
    super(
      'INVALID_UPLOAD_PARTS',
      400,
      'Upload parts do not match the expected part list',
    );
  }
}

export class UploadSizeMismatchException extends DomainException {
  constructor() {
    super(
      'UPLOAD_SIZE_MISMATCH',
      422,
      'Uploaded file size does not match the declared size',
    );
  }
}
