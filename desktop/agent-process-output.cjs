function createCurrentProcessOutputHandler(child, isCurrent, onOutput) {
  return (chunk) => {
    if (!isCurrent(child)) return;
    onOutput(chunk);
  };
}

module.exports = { createCurrentProcessOutputHandler };
