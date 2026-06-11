#include <bits/stdc++.h>
using namespace std;

int main() {
    

    int t;
    cin >> t;

    while (t--) {
        string s;
        cin>>s;
        long long t=0,o=0;
        for (char c:s){
            if (c=='2'){
                t++;
            } else if (c=='1' || c=='3'){
                o=max(o+1,t+1);

            }
            
        }
        long long k=max(t,o);
        cout<<s.size()-k<<endl;
    }

    return 0;
}