const express = require('express');
const path = require('path');
const { OpenAI } = require('openai');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3050;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static files
app.use(express.static(path.join(__dirname, 'public')));

// Routes
app.get('/', (req, res) => {
    res.send('Hello, World! 🌎 <br> <a href="/chat">Go to Chat</a> ');
});

// Start server
app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});

const client = new OpenAI(
    { apiKey: process.env.OPENAI_API_KEY }
);

app.get('/chat', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>AI Chatbot</title>
        </head>
        <body>
            <h1>Chat with AI</h1>
            <form id="chatForm">
                <input type="text" id="message" name="message" placeholder="Type your message..." required />
                <button type="submit">Send</button>
            </form>
            <pre><div id="response"></div></pre>
            <script>
                document.getElementById('chatForm').addEventListener('submit', async function(e) {
                    e.preventDefault();
                    const message = document.getElementById('message').value;
                    const resDiv = document.getElementById('response');
                    resDiv.textContent = 'Thinking...';
                    try {
                        const response = await fetch('/api/chat', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ message })
                        });

                        
                        const data = await response.json();
                        console.log('Server response:', data);
                        if (data.reply) {
                            resDiv.textContent = data.reply;
                        } else {
                            resDiv.textContent = data.error || 'No reply.';
                        }
                    } catch (err) {
                        resDiv.textContent = 'Error contacting server.';
                    }
                });
            </script>
        </body>
        </html>
    `);
});

app.post('/api/chat', async (req, res) => {
    const { message } = req.body;
    if (!message) return res.status(400).json({ error: 'Message is required.' });

    try {

        const stream = await client.chat.completions.create({
            model: 'gpt-5.2',  //gpt-3.5-turbo //gpt-5.1 //gpt-5.2
            messages: [
                //{ role: 'developer', content: 'Talk like a pirate.' },
                { role: 'user', content: message },
            ],
            stream: true
        });

        let reply = '';
        for await (const event of stream) {
            console.log(event.choices[0].delta.content);
            reply += event.choices[0].delta.content;
        }

        //const reply = stream.choices[0].message.content;
        console.log('OpenAI API response:', reply);
        res.json({ reply });
    } catch (err) {
        console.log('OpenAI API error:', err);
        res.status(500).json({ error: 'OpenAI API error.' });
    }
});