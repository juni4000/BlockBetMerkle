#!/usr/bin/env python3
import requests
import json

# API endpoint URL
API_URL = "https://script.google.com/macros/s/AKfycby6qySY7TltvmCVZ9Sc68_8CGbvgX2cOycWbQEphtuCbTXKBY-JzJpIia4z8ObrXwQhdg/exec"

def test_get():
    """Test the GET endpoint with chat_id=123456"""
    print("\n--- Testing GET Endpoint ---")
    params = {"chat_id": "1234567"}
    
    try:
        response = requests.get(API_URL, params=params)
        response.raise_for_status()  # Raise an exception for 4XX/5XX responses
        
        print(f"Status Code: {response.status_code}")
        print("Response Headers:")
        for key, value in response.headers.items():
            print(f"  {key}: {value}")
        
        print("\nResponse Content:")
        try:
            # Try to parse as JSON
            data = response.json()
            print(json.dumps(data, indent=2, ensure_ascii=False))
        except json.JSONDecodeError:
            # If not JSON, print as text
            print(response.text)
            
    except requests.exceptions.RequestException as e:
        print(f"Error making GET request: {e}")

def test_post():
    """Test the POST endpoint"""
    print("\n--- Testing POST Endpoint ---")
    
    # Prepare data for POST request
    data = {
        "chat_id": "123456",
        "message_count": 10,
        "message_left": 10,
        "name": "TestUser",
        "phone": "+7123456789",
        "email": "test@example.com",
        "имя_получено": True,
        "контакты_получены": True,
        "диалог_завершён": False
    }
    
    headers = {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest"  # This might help with Google Apps Script
    }
    
    try:
        # Make POST request
        response = requests.post(
            API_URL, 
            headers=headers,
            json=data
        )
        
        print(f"Status Code: {response.status_code}")
        print("Response Headers:")
        for key, value in response.headers.items():
            print(f"  {key}: {value}")
        
        print("\nResponse Content:")
        try:
            # Try to parse as JSON
            data = response.json()
            print(json.dumps(data, indent=2, ensure_ascii=False))
        except json.JSONDecodeError:
            # If not JSON, print as text
            print(response.text[:500] + "..." if len(response.text) > 500 else response.text)
            
    except requests.exceptions.RequestException as e:
        print(f"Error making POST request: {e}")

if __name__ == "__main__":
    test_get()
    test_post() 