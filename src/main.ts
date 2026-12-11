import './styles.css';
import { PrismStrikeApp } from './app';

const stage = document.getElementById('stage');
const popups = document.getElementById('popups');
const hud = document.getElementById('hud');

if (!stage || !popups || !hud) {
  throw new Error('PRISM STRIKE mount containers are missing');
}

const app = new PrismStrikeApp(stage, popups, hud);

if (import.meta.hot) {
  import.meta.hot.dispose(() => app.dispose());
}
