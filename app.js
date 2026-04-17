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


                        const reader = response.body.getReader();
                        const decoder = new TextDecoder();

                        let buffer = "";
                        let firstChunk = true;

                        while (true) {
                            const { value, done } = await reader.read();

                            if (done) break;
                            if (firstChunk) {
                                resDiv.textContent = '';
                                firstChunk = false;
                            }

                            buffer += decoder.decode(value, { stream: true });

                            // Split on newline (NDJSON format)
                            const parts = buffer.split("\\n");
                            buffer = parts.pop(); // keep incomplete chunk

                            for (const part of parts) {
                                if (!part.trim()) continue;

                                const json = JSON.parse(part);
                                console.log("Chunk:", json);
                                if (json.chunk && json.chunk.reply) {
                                    resDiv.textContent += json.chunk.reply;
                                } else if (json.chunk && json.chunk.error) {
                                    resDiv.textContent = json.done.error || 'No reply.';
                                } else if (json.done && json.done.error) {
                                    resDiv.textContent = json.done.error || 'No reply.';
                                }   

                            }

                        }


                    } catch (err) {
                        console.error('Error:', err);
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

        //temp applied first, then top_p
        //low temp, low top_p = highly deterministic, repetitive, less creative
        //temperature: 0.0001; top_p: 0.0001 

        //high temp, high top_p = more random, creative, less deterministic
        //temperature: 2.0; top_p: 1.0

        const stream = await client.chat.completions.create({
            model: 'gpt-5.2',
            // model: 'gpt-5.1',
            // model: 'gpt-3.5-turbo',
            // temperature: 0.0001, //2.0  //1.0 = default //picky or adventurous
            // top_p: 0.0001, //1.0 = default //how big is the menu
             
            // temperature: 2,
            // top_p: 1.0,

            temperature: 0,//0.000001,
            top_p: 1,

            seed: 12345, // Optional seed for reproducibility

            messages: [
                //{ role: 'developer', content: 'Talk like a pirate.' },
                { role: 'user', content: message },
            ],
            stream: true
        });

        res.setHeader("Content-Type", "application/x-ndjson");
        res.setHeader("Transfer-Encoding", "chunked");

        let reply = '';
        for await (const event of stream) {
            // console.log(event.choices[0].delta.content);
            reply += event.choices[0].delta.content;
            res.write(JSON.stringify({ chunk: { reply: event.choices[0].delta.content } }) + "\n");
        }

        console.log('OpenAI API response:', reply);

        res.write(JSON.stringify({ done: true }) + "\n");
        res.end();
    }
    catch (err) {

        if (err instanceof OpenAI.APIError) {
            console.log("OpenAI API Error: ", err);
            console.error(err.status);  // e.g. 401
            console.error(err.message); // e.g. "Invalid API Key"
            console.error(err.type);    // e.g. "invalid_request_error"
            res.write(JSON.stringify({ done: { error: `OpenAI API error: ${err.message}` } }) + "\n");
            res.end();
            // res.json({ done: { error: `OpenAI API error: ${err.message}` } });
        } else {
            // Non-API error (e.g. network issue)
            console.error("Other Error: ",err);
            res.write(JSON.stringify({ done: { error: `General OpenAI API error: ${err.message}` } }) + "\n");
            res.end();
            // res.json({ done: { error: `General OpenAI API error: ${err.message}` } });
        }
    }
});