export function basePath(value = "/") {
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(value))
    throw Error("OPENCHAT_BASE_PATH must be / or /prefix/");
  return value;
}
