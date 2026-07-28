/* =============================================================================
   Настройки трансляции результатов (Firebase Realtime Database).

   Сюда нужно вписать два значения из консоли Firebase — оба публичные,
   они и задуманы так, чтобы лежать в коде страницы:

     apiKey       — Project settings → General → Web API Key
     databaseURL  — Realtime Database → адрес вида
                    https://<проект>-default-rtdb.<регион>.firebasedatabase.app

   Пока поля пустые, трансляция просто выключена: «Поделиться» работает
   по-старому — ссылкой-снимком, в которой турнир упакован целиком.
   ============================================================================= */
window.App = window.App || {};
window.App.LiveConfig = {
  apiKey: 'AIzaSyDx1DzGn30yKobi3uPuprZR7CaUyHanI0Q',
  databaseURL: 'https://padel-americano-f00b9-default-rtdb.europe-west1.firebasedatabase.app'
};
