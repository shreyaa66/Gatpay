class ApiError extends Error {
  constructor(status, code, description, field) {
    super(description);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

const badRequest = (description, field) => new ApiError(400, 'BAD_REQUEST_ERROR', description, field);
const notFound = (description = 'The requested resource does not exist') => new ApiError(404, 'NOT_FOUND', description);
const unauthorized = (description = 'Authentication failed') => new ApiError(401, 'UNAUTHORIZED', description);
const forbidden = (description = 'You are not allowed to do this') => new ApiError(403, 'FORBIDDEN', description);

// Shape follows Razorpay's: { error: { code, description, field } }
function errorHandler(err, req, res, _next) {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'BAD_REQUEST_ERROR', description: 'Request body is not valid JSON' } });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'BAD_REQUEST_ERROR', description: 'Request body is too large' } });
  }
  if (err instanceof ApiError) {
    const body = { code: err.code, description: err.message };
    if (err.field) body.field = err.field;
    return res.status(err.status).json({ error: body });
  }
  console.error('[error]', req.method, req.originalUrl, err);
  res.status(500).json({ error: { code: 'SERVER_ERROR', description: 'Something went wrong. Please try again.' } });
}

function notFoundHandler(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', description: 'No such endpoint' } });
}

module.exports = { ApiError, badRequest, notFound, unauthorized, forbidden, errorHandler, notFoundHandler };
