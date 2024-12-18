// Include necessary libraries
const socketio = require("socket.io");
const express = require("express");
const { error } = require("console");
const sql = require('sqlite3').verbose();
let currentAnswer = "";
let drawerChanging = {}

// Create an Express application
const app = express();

// Serve static files from the 'web' directory
app.use(express.static("web"));

// Start the server on port 3000
const server = app.listen(3000, function () {
  console.log("Server running on port 3000");
});

// Attach Socket.io to the server
const io = socketio(server);

// Initialize data structures to manage rooms and public rooms
let rooms = {}; // Stores rooms with their users and privacy settings
let openPublicRooms = []; // List of public rooms available for random joining

// SQLite database setup for prompts
const db2 = new sql.Database('Prompts.db');
var db = new sql.Database('Prompts.db');
var db3 = new sql.Database('Users.db');

//user table creation
db3.serialize(() => {
  db3.run('CREATE TABLE IF NOT EXISTS Users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, score INTEGER DEFAULT 0, room_name TEXT, is_drawer INTEGER, turn_order INTEGER)', (err) => {
    if (err) {
      console.log("Error creating user table.", err);
    } else {
      console.log("Users table created or already exists.");
    }
  });
});



function tabulate(data, names) {
  console.log(data)
  let rowCounter = 0
 var st = "<table><tr>"
 // setup the header names
 for (n of names) {
 st = st + "<td>" + n + "</td>"
 }
 st = st + "</tr>"
 // do the rows
 for (r of data) {
  st = st + "<tr class='row" + rowCounter + "'>"
 for (var c = 0; c < names.length; c++) {
 st = st + "<td>" + r[names[c]] + "</td>"
 }
 st = st + "</tr>"
rowCounter++
 }
 // finish the table off
 st = st + "</table>"
 return st
}



function chooseDrawer(roomName) {
  // Check if a drawer change is already in progress
  if (drawerChanging[roomName]) {
    console.log("Drawer change already in progress for room:", roomName);
    return;
  }

  // Set the lock
  drawerChanging[roomName] = true;

  //return all users in a given room
  db3.all("SELECT * FROM Users WHERE room_name = ?", [roomName], (err, rows) => {
    if (err) {
      console.error("Error picking drawer:", err);
      drawerChanging[roomName] = false;
      return;
    }
    if (!rows || rows.length === 0) {
      console.log("No users in room:", roomName);
      drawerChanging[roomName] = false;
      return;
    }
// find current drawer, set index of next drawer
    const currentDrawer = rows.find(user => user.is_drawer === 1);
    let nextDrawerIndex;
// reset drawer status
    if (currentDrawer) {
      nextDrawerIndex = (rows.indexOf(currentDrawer) + 1) % rows.length;
      db3.run("UPDATE Users SET is_drawer = 0 WHERE id = ?", [currentDrawer.id], (err) => {
        if (err) {
          console.error("Error resetting current drawer:", err);
          drawerChanging[roomName] = false;
          return;
        }
        updateNewDrawer(rows, nextDrawerIndex, roomName);
      });
    } else {
      nextDrawerIndex = 0;
      updateNewDrawer(rows, nextDrawerIndex, roomName);
    }
  });
}
// update drawer status for new drawer
function updateNewDrawer(users, index, roomName) {
  const newDrawer = users[index];
  db3.run("UPDATE Users SET is_drawer = 1 WHERE id = ?", [newDrawer.id], (err) => {
    if (err) {
      console.error("Error setting new drawer:", err);
      drawerChanging[roomName] = false;
      return;
    }
    // Log the current drawer list to check consistency
    db3.all("SELECT username, is_drawer FROM Users WHERE room_name = ?", [roomName], (err, result) => {
      if (err) {
        console.error("Error fetching updated drawers:", err);
        drawerChanging[roomName] = false;
        return;
      }
      //tell clients who new drawer is
      io.to(roomName).emit("Drawer", newDrawer.username);
      console.log("New drawer selected:", newDrawer.username, "in room:", roomName);
      console.log("Updated drawer statuses in room:", roomName, result);

      // Release the lock
      drawerChanging[roomName] = false;
    });
  });
}
// new round received
io.on("newRound", function (currentRoom) {
  console.log("stp 1")
  chooseDrawer(currentRoom);
});


// req to update score received
io.on("updateScore", function(data) {
  updateUserScore(myName, 10);
});
// function to later db records to update user score
function updateUserScore(myName, scoreToAdd){
  db3.serialize(()=> {
    const stmt= db3.prepare("UPDATE Users SET score = score + ? WHERE username = ?"); 
    stmt.run(scoreToAdd, myName, (err) => {
      if (err) {
        console.log("Error updating score:", err);
      }
      else {
        console.log(myName + " score increased by  " + scoreToAdd)
      }
      });
    stmt.finalize()
    })
}
// cards table
db2.serialize(() => {
  db2.run("CREATE TABLE IF NOT EXISTS Cards (prompt TEXT)", (err) => {
    if (err) {
      console.error("Error creating Cards table:", err);
    } else {
      let cards = [
        "Rollercoaster", "Spaceship", "Submarine", "Haunted house", "Dragonfly",
      ];

      let stmt = db2.prepare("INSERT INTO Cards (prompt) VALUES (?)");
      cards.forEach((card) => {
        stmt.run(card);
      });
      stmt.finalize();
      console.log('Prompts inserted into Cards table');
    }
  });
});

// Handle new connections
io.on("connection", function (socket) {
  const user = socket.id;
  let myName = user; 
  console.log("New connection from " + myName);
// add user to storage
  function addUser(myName, roomName, socket){
    db3.serialize(() => {
      const stmt = db3.prepare("INSERT INTO Users (username, score, room_name) VALUES (?, 0, ?)");
      stmt.run(myName, roomName, (err) => {
        if (err) {
          console.error("Error inserting user:", err)
        }
        else {
          console.log(myName + " added to room " + roomName + " with score 0")
          // Correct reference to socket.currentRoom
          chooseDrawer(roomName)
        }
        })
      stmt.finalize();
    });
  }

  // Handle setting the username
  socket.on("set username", (username) => {
    myName = username || user;
    console.log("Username set to: " + myName);
    if (socket.currentRoom){
      io.to(socket.currentRoom).emit("new user", myName);
    }
  });

  // new chat received, emit
  socket.on("newChat", function (message) {
    console.log("Server got:", message);

    io.to(socket.currentRoom).emit("receive", myName + ": " + message);
  });
//emit clear status when clear received from room
  socket.on("clear", function (){
    io.to(socket.currentRoom).emit("clear");
  })
  // emit scores when requested
   socket.on('getHighScores', function() {
     if (!socket.currentRoom) return;
  db3.all('SELECT username as "Player Name", score as "Score" FROM Users WHERE room_name = ? ORDER BY Score DESC LIMIT 10', [socket.currentRoom], (err, rows) => {
    if (err) {
      console.log(err)
    }
    else{
    var t = tabulate(rows, ['Player Name', 'Score']);
    socket.emit('highScores', t);
    console.log("High scores fetched successfully");
  }})
   })
// request for current prompt received
socket.on("currentPrompt", function(data){
  currentAnswer = data.toLowerCase()
})
  // new guess received, mark, score and feedback
  socket.on("newGuess", function(guess, duration){
    if (!socket.currentRoom) return
    currentAnswer=currentAnswer.toLowerCase()
    guess=guess.toLowerCase()
    console.log("Current Answer:", currentAnswer);
    console.log("Guess:", guess);
    if (guess === currentAnswer){
      award = Math.floor((duration/60)*100)
      updateUserScore(myName, award)
      console.log("Ready to send")
      if (duration!=0){
        answer = true
      io.to(socket.currentRoom).emit("answermark", currentAnswer, answer, myName, guess, 10)}
      console.log("selecting")
      chooseDrawer(socket.currentRoom)
      console.log("new drawer emitted")
    }  
    else {
      answer=false
      io.to(socket.currentRoom).emit("answermark", currentAnswer, answer, myName, guess)
    }
  })
// get prompt from database as client asked, send back
  socket.on('getPrompt', function(data) {
     db.all('SELECT * FROM Cards ORDER BY RANDOM() LIMIT 1', function(err, rows) {
         if (!err && rows.length > 0) {
           io.to(socket.currentRoom).emit('newPrompt', rows[0].prompt); // Send the actual prompt
         }
       });

     });
  // Handle creating a new room

  socket.on('createRoom', function (roomName, privsettings) {
    socket.currentRoom = roomName;
    if (rooms[roomName]) {
      socket.emit("createRoomError", "Room name already exists.");
    } else {
      rooms[roomName] = { users: [myName], privacy: privsettings };
      socket.join(roomName);
      console.log(`${myName} created and joined room: ${roomName}`);

      if (privsettings === "Public") {
        openPublicRooms.push(roomName);
      }
      addUser(myName, roomName)
      socket.emit("createRoomSuccess", roomName);
    }
  });
  //handle randomisation of room joining
  socket.on('joinRandom', function(){
    const randomIndex = Math.floor(Math.random() * openPublicRooms.length);
    const randomRoom = openPublicRooms[randomIndex];
    socket.join(randomRoom);
    socket.currentRoom = randomRoom;
    addUser(myName, randomRoom)
    socket.emit("joinRoomSuccess", randomRoom);
  })
  // Handle joining an existing room
  socket.on('joinRoom', function (roomName) {
    if (rooms[roomName]) {
      rooms[roomName].users.push(myName);
      socket.join(roomName);
      socket.currentRoom = roomName
      console.log(`${myName} joined room: ${roomName}`);
      addUser(myName, roomName)
      socket.currentRoom = roomName
      socket.emit("joinRoomSuccess", roomName);
    } else {
      socket.emit("joinRoomError", "Room does not exist.");
    }
  });

  // Handle receiving drawing coordinates
  socket.on("newCo", function (data) {
    if (socket.currentRoom) {
      socket.to(socket.currentRoom).emit("coord", data);
    }
  });
  //database for cards
  db.run("CREATE TABLE IF NOT EXISTS Cards (prompt TEXT)", (err) => {
    if (err) {
      console.log("Error creating table", err);
    } else {
      // Insert the cards data
      let cards = [
        // Famous Landmarks
        "Eiffel Tower", "Big Ben", "Colosseum", "Great Wall of China", "Taj Mahal", "Statue of Liberty",
        "Leaning Tower of Pisa", "Sydney Opera House", "Stonehenge", "Pyramids of Giza", "Golden Gate Bridge", "Brandenburg Gate",

        // Everyday Objects
        "Coffee mug", "Smartphone", "Book", "Pen", "Key", "Shoe", "Hat", "Glasses", "Watch", "Wallet",
        "Laptop", "Television", "Refrigerator", "Car", "Bicycle", "Tree", "Flower", "House", "Chair", "Table",

        // Animals
        "Dog", "Cat", "Horse", "Bird", "Fish", "Elephant", "Lion", "Tiger", "Monkey", "Panda",
        "Giraffe", "Zebra", "Snake", "Turtle", "Butterfly", "Bee", "Spider", "Shark", "Dolphin", "Whale",

        // People, Places
        "Astronaut", "Pirate", "Robot", "Witch", "Wizard", "Fairy", "Alien", "Ninja", "Cowboy", "Superhero",
        "Forest", "Beach", "Mountain", "Desert", "City", "Village", "Castle", "Space", "Underwater", "Sky",

        // Actions
        "Running", "Jumping", "Dancing", "Singing", "Laughing", "Crying", "Thinking", "Dreaming", "Eating", "Sleeping",
        "Fighting", "Hugging", "Kissing", "Waving", "Pointing", "Climbing", "Swimming", "Flying", "Hiding", "Searching",

        // Random Fun Prompts
        "Time machine", "Magic wand", "Dragon", "Unicorn", "Robot dinosaur", "Alien spaceship", "Haunted house",
        "Pirate ship", "Mermaid", "Ninja turtle", "Superhero battle", "Candy land", "Chocolate factory", "Ice cream world",
        "Video game character", "Anime character", "Comic book hero", "Movie scene", "Book cover", "Fantasy creature"
      ];

      // Insert each card into the Cards table
      cards.forEach((card) => {
        db.run("INSERT INTO Cards (prompt) VALUES (?)", [card], function(err) {
          if (err) {
            return console.error(err.message);
          }
        });
      });

      console.log('Completed');
    }
  });

  // handle disconnection including closing rooms with no users remaining, with db records deleted
  socket.on('disconnect', function () {
    if (socket.currentRoom && rooms[socket.currentRoom]) {
      rooms[socket.currentRoom].users = rooms[socket.currentRoom].users.filter(u => u !== myName);
      if (rooms[socket.currentRoom].users.length === 0) {
        console.log("no one in" + socket.currentRoom)
        delete rooms[socket.currentRoom];
        db3.all("DELETE FROM Users WHERE room_name = ?", [socket.currentRoom], (err) => {
          if (err) {
            console.error("Error deleting users from room:", err);
          } else {
            console.log("Users deleted from room:", socket.currentRoom);
          }
        });
        openPublicRooms = openPublicRooms.filter(r => r !== socket.currentRoom);
      }
    }
    console.log(myName + " disconnected");
  })})