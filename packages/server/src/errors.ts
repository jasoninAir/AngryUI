/** Base application error carrying HTTP status code and machine-readable code. */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class SecurityError extends AppError {
  constructor(message = 'Access denied: path outside allowed roots') {
    super(message, 403, 'SECURITY_ERROR');
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(message, 404, 'NOT_FOUND');
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Invalid input') {
    super(message, 400, 'VALIDATION_ERROR');
  }
}

export class FileTooLargeError extends AppError {
  constructor(message = 'File exceeds maximum allowed size') {
    super(message, 413, 'FILE_TOO_LARGE');
  }
}

export class BinaryFileError extends AppError {
  constructor(message = 'Binary files cannot be embedded as text') {
    super(message, 400, 'BINARY_FILE');
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Operation conflicts with current state') {
    super(message, 409, 'CONFLICT');
  }
}
