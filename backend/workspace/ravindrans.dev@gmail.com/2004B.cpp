#include <bits/stdc++.h>
using namespace std;

int main() {
    int t;
    cin>>t;
    while(t--){
        int l1,l2,r1,r2;
        cin>>l1>>r1;
        cin>>l2>>r2;
        int c=0;
        int x=max(l1,l2);
        int y=min(r1,r2);
        if (x>y) {
            cout<<1<<endl;

        } else{
            c=abs(y-x);
            if (l1<x || l2<x){
                c++;
            } 
            if (r1>y || r2>y){
                c++;
            }
            cout<<c<<endl;
        }
        

    }

    return 0;
}