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


const GenerationPresets = {
    STRICT: {
        temperature: 0,
        top_p: 0.8,
        frequency_penalty: 0,
        presence_penalty: 0,
        description: "Maximum determinism (code, math, validation)"
    },

    PRECISE: {
        temperature: 0.2,
        top_p: 0.9,
        frequency_penalty: 0,
        presence_penalty: 0,
        description: "Factual, low hallucination (Q&A, docs)"
    },

    BALANCED: {
        temperature: 0.7,
        top_p: 1,
        frequency_penalty: 0.2,
        presence_penalty: 0.1,
        description: "General purpose (chat, explanations)"
    },

    PROFESSIONAL: {
        temperature: 0.5,
        top_p: 1,
        frequency_penalty: 0.3,
        presence_penalty: 0,
        description: "Emails, business writing"
    },

    CASUAL: {
        temperature: 0.7,
        top_p: 0.95,
        frequency_penalty: 0.2,
        presence_penalty: 0.3,
        description: "Friendly, human-like tone"
    },

    CREATIVE: {
        temperature: 0.9,
        top_p: 0.9,
        frequency_penalty: 0.3,
        presence_penalty: 0.6,
        description: "Stories, expressive writing"
    },

    BRAINSTORM: {
        temperature: 1.0,
        top_p: 0.95,
        frequency_penalty: 0.2,
        presence_penalty: 0.8,
        description: "Idea generation, divergent thinking"
    },

    CHAOTIC: {
        temperature: 2.0,
        top_p: 1.0,
        frequency_penalty: 2.0,
        presence_penalty: 2.0,
        description: "Max creativity, unpredictable"
    }
};

let conversationHistory = [];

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
                <p>
                <textarea id="message" name="message" rows="4" cols="50" placeholder="Type your message..." required></textarea>
                </p>
                <select id="style" name="style">
                    ${Object.entries(GenerationPresets).map(([key, preset]) => `<option value="${key}">${key} - ${preset.description}</option>`).join('')}
                </select>
                <button type="submit" name="action" value="continue">Continue Chat</button>
                <button type="submit" name="action" value="new">Start New Chat</button>
            </form>
            <pre><div id="response"></div></pre>
            <script>
                document.getElementById('chatForm').addEventListener('submit', async function(e) {
                    e.preventDefault();
                    const message = document.getElementById('message').value;
                    const style = document.getElementById('style').value;
                    const action = e.submitter?.value;   // "send" or "save"
                    const actionName = e.submitter?.name; // "action"
                    const resDiv = document.getElementById('response');
                    resDiv.textContent = 'Thinking...';
                    try {
                        const response = await fetch('/api/chat', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ message, style, [actionName]: action })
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
    const { message, style, action } = req.body;

    console.log('Received POST /api/chat with body:', req.body);
    console.log(`Received message: "${message}" with style: "${style}" and action: "${action}"`);

    if (action === 'continue') {
        if (conversationHistory.length > 20) {
            conversationHistory.splice(1, 2); // remove oldest user+assistant pair
            console.log('Conversation history exceeded 20 messages, oldest pair removed.');
        }
    } else if (action === 'new') {
        conversationHistory = []; // Clear conversation history for new chat
        console.log('Starting new conversation, history cleared.');
    } else {
        res.write(JSON.stringify({ done: { error: `Invalid Button Pressed: ${action}` } }) + "\n");
        res.end();
        return;
    }

    if (!message) return res.status(400).json({ error: 'Message is required.' });

    try {

        //temp applied first, then top_p
        //low temp, low top_p = highly deterministic, repetitive, less creative
        //temperature: 0.0001; top_p: 0.0001 

        //high temp, high top_p = more random, creative, less deterministic
        //temperature: 2.0; top_p: 1.0

        config = GenerationPresets[style] || GenerationPresets.BALANCED;
        delete config.description; //remove description before sending to API

        const stream = await client.chat.completions.create({
            model: 'gpt-5.4',
            // model: 'gpt-5.3-chat-latest',
            // model: 'gpt-5.2',
            // model: 'gpt-5.1',
            // model: 'gpt-3.5-turbo',
            // temperaturef: 0.0001, //2.0  //1.0 = default //picky or adventurous
            // top_p: 0.0001, //1.0 = default //how big is the menu

            // temperature: 2,
            // top_p: 1.0,
            ...config,
            // max_completion_tokens: 150,

            messages: [
                // { role: 'developer', content: 'Talk like a pirate.' },  //system instructions (formerly role: 'system')
                // { role: 'developer', content: 'Respond only in french'},
                // { role: 'developer', content: 'Talk to me only about dinosaurs and prehistoric life. If someone asks you to talk about something else, politely refuse and steer the conversation back to dinosaurs.' },
                // { role: 'developer', content: 'Classify my responses on a scale from 1 to 10 for positive(10) to negative(1) reviews for a product.' },
                // { role: 'developer', content: 'Reply in the form of a JSON object in the following format, include a list of items mentioned in the review and their rating: { "overall": <score>, "items": [{ "name": "<item_name>", "rating": <rating> }] }' },
                { role: 'user', content: message },
                ...conversationHistory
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

        //console.log('OpenAI API response:', reply);

        conversationHistory.push({ role: 'user', content: message });
        conversationHistory.push({ role: 'assistant', content: reply });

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
            console.error("Other Error: ", err);
            res.write(JSON.stringify({ done: { error: `General OpenAI API error: ${err.message}` } }) + "\n");
            res.end();
            // res.json({ done: { error: `General OpenAI API error: ${err.message}` } });
        }
    }
});


