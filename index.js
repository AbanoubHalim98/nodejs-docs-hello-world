
// ***************************************************************************
// Bank API - Microsoft Web Dev For Beginners
// Extended with Azure Event Grid Blob Notification Demo
// ***************************************************************************

const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const crypto = require('crypto');
const pkg = require('./package.json');

// App constants
const port = process.env.PORT || 3000;
const apiPrefix = '/api';

// In-memory demo data (not suitable for production)
const db = {
  test: {
    user: 'test',
    currency: '$',
    description: 'Test account',
    balance: 75,
    transactions: [
      { id: '1', date: '2020-10-01', object: 'Pocket money', amount: 50 },
      { id: '2', date: '2020-10-03', object: 'Book', amount: -10 },
      { id: '3', date: '2020-10-04', object: 'Sandwich', amount: -5 }
    ]
  },
  jondoe: {
    user: 'jondoe',
    currency: '$',
    description: 'Second test account',
    balance: 150,
    transactions: [
      { id: '1', date: '2022-10-01', object: 'Gum', amount: -2 },
      { id: '2', date: '2022-10-03', object: 'Book', amount: -10 },
      { id: '3', date: '2022-10-04', object: 'Restaurant', amount: -45 }
    ]
  }
};

// Recent BlobCreated events (in memory only)
const blobEvents = [];
const receivedEventIds = new Set();
const MAX_EVENTS = 50;

// Create Express application
const app = express();

app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json({ limit: '1mb' }));

// Preserve existing localhost CORS behavior
app.use(cors({ origin: /http:\/\/(127(\.\d){3}|localhost)/ }));
app.options('*', cors());

const router = express.Router();

// ***************************************************************************
// Existing website
// ***************************************************************************

app.get('/', (req, res) => {
  return res.send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <title>Welcome</title>
    </head>
    <body>
      <h1 style="color: blue; font-family: Arial; font-size: 36px;">
        Wekcome to Khazakhstan!
      </h1>
      <p>
        <a href="/events">View Azure Event Grid Notifications</a>
      </p>
    </body>
    </html>
  `);
});

app.get('/api', (req, res) => {
  return res.send('Fabrikam Bank API');
});

// ***************************************************************************
// Existing Bank API
// ***************************************************************************

// Create an account
router.post('/accounts', (req, res) => {
  if (!req.body.user || !req.body.currency) {
    return res.status(400).json({ error: 'Missing parameters' });
  }

  if (db[req.body.user]) {
    return res.status(409).json({ error: 'User already exists' });
  }

  let balance = req.body.balance;

  if (balance && typeof balance !== 'number') {
    balance = parseFloat(balance);

    if (isNaN(balance)) {
      return res.status(400).json({
        error: 'Balance must be a number'
      });
    }
  }

  const account = {
    user: req.body.user,
    currency: req.body.currency,
    description: req.body.description || `${req.body.user}'s budget`,
    balance: balance || 0,
    transactions: []
  };

  db[req.body.user] = account;

  return res.status(201).json(account);
});

// Get account
router.get('/accounts/:user', (req, res) => {
  const account = db[req.params.user];

  if (!account) {
    return res.status(404).json({
      error: 'User does not exist'
    });
  }

  return res.json(account);
});

// Delete account
router.delete('/accounts/:user', (req, res) => {
  const account = db[req.params.user];

  if (!account) {
    return res.status(404).json({
      error: 'User does not exist'
    });
  }

  delete db[req.params.user];

  return res.sendStatus(204);
});

// Add transaction
router.post('/accounts/:user/transactions', (req, res) => {
  const account = db[req.params.user];

  if (!account) {
    return res.status(404).json({
      error: 'User does not exist'
    });
  }

  if (!req.body.date || !req.body.object || !req.body.amount) {
    return res.status(400).json({
      error: 'Missing parameters'
    });
  }

  let amount = req.body.amount;

  if (amount && typeof amount !== 'number') {
    amount = parseFloat(amount);
  }

  if (amount && isNaN(amount)) {
    return res.status(400).json({
      error: 'Amount must be a number'
    });
  }

  const id = crypto
    .createHash('md5')
    .update(req.body.date + req.body.object + req.body.amount)
    .digest('hex');

  if (account.transactions.some(transaction => transaction.id === id)) {
    return res.status(409).json({
      error: 'Transaction already exists'
    });
  }

  const transaction = {
    id,
    date: req.body.date,
    object: req.body.object,
    amount
  };

  account.transactions.push(transaction);
  account.balance += transaction.amount;

  return res.status(201).json(transaction);
});

// Delete transaction
router.delete('/accounts/:user/transactions/:id', (req, res) => {
  const account = db[req.params.user];

  if (!account) {
    return res.status(404).json({
      error: 'User does not exist'
    });
  }

  const transactionIndex = account.transactions.findIndex(
    transaction => transaction.id === req.params.id
  );

  if (transactionIndex === -1) {
    return res.status(404).json({
      error: 'Transaction does not exist'
    });
  }

  account.transactions.splice(transactionIndex, 1);

  return res.sendStatus(204);
});

// ***************************************************************************
// Azure Event Grid Webhook
// ***************************************************************************

app.post('/api/events', (req, res) => {
  const events = Array.isArray(req.body)
    ? req.body
    : [req.body];

  // Handle Event Grid subscription validation
  const validationEvent = events.find(event =>
    event &&
    event.eventType ===
      'Microsoft.EventGrid.SubscriptionValidationEvent'
  );

  if (validationEvent) {
    const validationCode = validationEvent.data?.validationCode;

    if (!validationCode) {
      return res.status(400).json({
        error: 'Missing validation code'
      });
    }

    console.log('Event Grid subscription validation received');

    return res.status(200).json({
      validationResponse: validationCode
    });
  }

  // Process BlobCreated notifications
  for (const event of events) {
    if (!event ||
        event.eventType !== 'Microsoft.Storage.BlobCreated') {
      continue;
    }

    // Basic in-memory duplicate suppression for the demo
    if (event.id && receivedEventIds.has(event.id)) {
      continue;
    }

    const blobUrl = event.data?.url || '';

    let fileName = 'Unknown file';

    try {
      fileName = decodeURIComponent(
        blobUrl.split('/').pop() || 'Unknown file'
      );
    } catch {
      fileName = blobUrl.split('/').pop() || 'Unknown file';
    }

    const notification = {
      id: event.id || '',
      fileName,
      eventType: event.eventType,
      blobUrl,
      time: event.eventTime || new Date().toISOString()
    };

    blobEvents.unshift(notification);

    if (event.id) {
      receivedEventIds.add(event.id);
    }

    console.log('Blob uploaded:', fileName);
  }

  // Keep the latest 50 events
  while (blobEvents.length > MAX_EVENTS) {
    const removed = blobEvents.pop();

    if (removed.id) {
      receivedEventIds.delete(removed.id);
    }
  }

  return res.sendStatus(200);
});

// Return recent events to the dashboard
app.get('/api/blob-events', (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json(blobEvents);
});

// ***************************************************************************
// Event Grid Live Dashboard
// ***************************************************************************

app.get('/events', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport"
            content="width=device-width, initial-scale=1.0">

      <title>Azure Event Grid Demo</title>

      <style>
        body {
          font-family: Arial, sans-serif;
          background: #f4f7fb;
          margin: 0;
          padding: 35px;
          color: #243247;
        }

        .container {
          max-width: 900px;
          margin: auto;
        }

        h1 {
          color: #0078d4;
        }

        .subtitle {
          color: #5d6b7a;
        }

        .status {
          background: #e7f3ff;
          padding: 14px;
          border-radius: 8px;
          margin: 22px 0;
        }

        .event {
          background: white;
          padding: 20px;
          margin: 14px 0;
          border-left: 5px solid #0078d4;
          border-radius: 8px;
          box-shadow: 0 2px 8px rgba(0,0,0,0.06);
        }

        .event h3 {
          margin-top: 0;
          color: #0078d4;
        }

        .event p {
          margin: 7px 0;
          overflow-wrap: anywhere;
        }

        .empty {
          padding: 35px;
          text-align: center;
          background: white;
          border-radius: 8px;
          color: #697586;
        }

        a {
          color: #0078d4;
        }
      </style>
    </head>

    <body>
      <main class="container">
        <h1>Azure Event Grid - Live Blob Notifications</h1>

        <p class="subtitle">
          Storage Account: products2027
        </p>

        <div class="status">
          Upload a file to Azure Blob Storage.
          New notifications will appear automatically.
        </div>

        <div id="events" class="empty">
          Waiting for BlobCreated events...
        </div>

        <p class="subtitle">
          Dashboard refreshes every 3 seconds.
          Notifications are stored in memory for this demo.
        </p>

        <p><a href="/">Back to Home</a></p>
      </main>

      <script>
        async function loadEvents() {
          const container = document.getElementById('events');

          try {
            const response = await fetch('/api/blob-events', {
              cache: 'no-store'
            });

            if (!response.ok) {
              throw new Error('Request failed');
            }

            const events = await response.json();

            container.replaceChildren();

            if (events.length === 0) {
              container.className = 'empty';
              container.textContent =
                'Waiting for BlobCreated events...';
              return;
            }

            container.className = '';

            events.forEach(event => {
              const card = document.createElement('article');
              card.className = 'event';

              const heading = document.createElement('h3');
              heading.textContent =
                'File uploaded: ' + event.fileName;

              const type = document.createElement('p');
              type.textContent = 'Event: ' + event.eventType;

              const time = document.createElement('p');
              time.textContent = 'Time: ' + event.time;

              const url = document.createElement('p');
              url.textContent = 'Blob URL: ' + event.blobUrl;

              card.append(heading, type, time, url);
              container.appendChild(card);
            });
          } catch (error) {
            container.className = 'empty';
            container.textContent =
              'Unable to load notifications. Please retry.';
          }
        }

        loadEvents();
        setInterval(loadEvents, 3000);
      </script>
    </body>
    </html>
  `);
});

// Preserve the existing Bank API routes
app.use(apiPrefix, router);

// Start the server
app.listen(port, () => {
  console.log('Server listening on port ' + port);
});
