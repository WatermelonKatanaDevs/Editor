'use strict';

const METHODS = [
  'ACL', 'BIND', 'CHECKOUT', 'CONNECT', 'COPY', 'DELETE', 'GET', 'HEAD',
  'LINK', 'LOCK', 'M-SEARCH', 'MERGE', 'MKACTIVITY', 'MKCALENDAR', 'MKCOL',
  'MOVE', 'NOTIFY', 'OPTIONS', 'PATCH', 'POST', 'PROPFIND', 'PROPPATCH',
  'PURGE', 'PUT', 'REBIND', 'REPORT', 'SEARCH', 'SOURCE', 'SUBSCRIBE',
  'TRACE', 'UNBIND', 'UNLINK', 'UNLOCK', 'UNSUBSCRIBE'
];

const STATUS_CODES = {
  100: 'Continue',
  101: 'Switching Protocols',
  102: 'Processing',
  103: 'Early Hints',
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  203: 'Non-Authoritative Information',
  204: 'No Content',
  205: 'Reset Content',
  206: 'Partial Content',
  207: 'Multi-Status',
  208: 'Already Reported',
  226: 'IM Used',
  300: 'Multiple Choices',
  301: 'Moved Permanently',
  302: 'Found',
  303: 'See Other',
  304: 'Not Modified',
  305: 'Use Proxy',
  307: 'Temporary Redirect',
  308: 'Permanent Redirect',
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  407: 'Proxy Authentication Required',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  411: 'Length Required',
  412: 'Precondition Failed',
  413: 'Payload Too Large',
  414: 'URI Too Long',
  415: 'Unsupported Media Type',
  416: 'Range Not Satisfiable',
  417: 'Expectation Failed',
  418: "I'm a Teapot",
  421: 'Misdirected Request',
  422: 'Unprocessable Entity',
  423: 'Locked',
  424: 'Failed Dependency',
  425: 'Too Early',
  426: 'Upgrade Required',
  428: 'Precondition Required',
  429: 'Too Many Requests',
  431: 'Request Header Fields Too Large',
  451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
  505: 'HTTP Version Not Supported',
  506: 'Variant Also Negotiates',
  507: 'Insufficient Storage',
  508: 'Loop Detected',
  509: 'Bandwidth Limit Exceeded',
  510: 'Not Extended',
  511: 'Network Authentication Required'
};

const HEADER_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const INVALID_HEADER_VALUE = /[\u0000-\u0008\u000A-\u001F\u007F]/;
const maxHeaderSize = 16384;

function validateHeaderName(name) {
  if (typeof name !== 'string' || !HEADER_TOKEN.test(name)) {
    const error = new TypeError('Header name must be a valid HTTP token ["' + name + '"]');
    error.code = 'ERR_INVALID_HTTP_TOKEN';
    error.field = name;
    throw error;
  }
}

function validateHeaderValue(name, value) {
  if (value === undefined) {
    const error = new TypeError('The "' + name + '" header content must not be undefined');
    error.code = 'ERR_HTTP_INVALID_HEADER_VALUE';
    error.field = name;
    throw error;
  }

  const values = Array.isArray(value) ? value : [value];
  for (const item of values) {
    const textValue = String(item);
    if (INVALID_HEADER_VALUE.test(textValue)) {
      const error = new TypeError('Invalid value "' + textValue + '" for header "' + name + '"');
      error.code = 'ERR_INVALID_CHAR';
      error.field = name;
      throw error;
    }
  }
}

function normalizeHeaderName(name) {
  return String(name).toLowerCase();
}

function createWebHeaders(headers = {}) {
  const result = new Headers();
  const entries = headers && typeof headers[Symbol.iterator] === 'function'
    ? headers
    : Object.entries(headers || {});

  for (const [name, value] of entries) {
    validateHeaderName(name);
    validateHeaderValue(name, value);

    if (Array.isArray(value)) {
      for (const item of value) result.append(name, item);
    } else {
      result.set(name, value);
    }
  }

  return result;
}

function isBodyAllowed(statusCode) {
  return statusCode !== 204 && statusCode !== 205 && statusCode !== 304;
}

module.exports = {
  METHODS,
  STATUS_CODES,
  maxHeaderSize,
  validateHeaderName,
  validateHeaderValue,
  normalizeHeaderName,
  createWebHeaders,
  isBodyAllowed
};
