function notFound(req, res) {
  res.status(404).json({ message: `No existe la ruta ${req.method} ${req.path}.` });
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ message: 'Ya existe un registro con esos datos.' });
  }
  if (error.code === 'ER_NO_REFERENCED_ROW_2') {
    return res.status(400).json({ message: 'El usuario o médico seleccionado no existe.' });
  }
  console.error(error);
  return res.status(error.status || 500).json({
    message: error.status ? error.message : 'Ocurrió un error interno.',
  });
}

module.exports = { notFound, errorHandler };
