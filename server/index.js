// Starts the API. The routes live in app.js so tests can run them without a fixed port.
import { app, onRailway } from './app.js';

app.listen(process.env.PORT || 3001, process.env.HOST || (onRailway ? '0.0.0.0' : '127.0.0.1'), () => console.log('ReScan API ready'));
