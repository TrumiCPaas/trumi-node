# Cómo contribuir

Para señalar un error o proponer una mejora, revisá los [issues abiertos](https://github.com/TrumiCPaas/trumi-node/issues). Si tu propuesta es nueva, indicá qué querés lograr, qué ocurrió y cómo reproducirlo.

Para enviar una corrección, creá una rama en tu copia del repositorio y abrí un pull request hacia `main`. Explicá el cambio y cómo lo verificaste. Revisá los enlaces en la vista previa y usá datos ficticios en los ejemplos.

Antes de enviar cambios, ejecutá `npm ci --ignore-scripts` y `npm run check` desde la raíz con Node.js 22 o 24. Si modificás una operación del SDK, incluí una prueba con el simulador o con los ejemplos de respuesta de la API. Las pruebas deben poder ejecutarse sin credenciales ni envíos.

Si el problema afecta a la seguridad, usá el [canal privado](SECURITY.md).
